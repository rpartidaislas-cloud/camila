-- SMYL · Entrevista inicial: la ficha del paciente avisa que MILA tiene respuestas sin pasar al expediente.
-- Requiere (ya aplicadas): 20270103100000 (smyl_interview_intakes, accept/release) y 20270116100000 (urgencia sin atender se conserva), 20270107110000 (columnas urgent_alert/urgent_ack_at) y 20270128120000 (definición vigente de smyl_can_access_patient).
-- Aditiva e idempotente: solo 2 funciones nuevas (create or replace); no toca tablas, columnas, datos ni funciones existentes.
--
-- Problema: al aceptar una entrevista, las respuestas de salud quedan en smyl_interview_intakes.answers (30 días) y solo pasan a la
-- historia si alguien abre el editor desde la lista de entrevistas. Quien entra por «Abrir ficha» no se entera y a los 30 días se pierden.
--
--  * smyl_interview_intake_patient_pending(p_patient): ¿hay respuestas de ESTE paciente sin pasar al expediente? Solo lectura.
--    DECISIÓN DE PERMISO: sin alcance clínico sobre el paciente (smyl_can_access_patient(..., 'clinical')) responde IGUAL que «no hay»
--    ({ok:true, pending:false}), sin error: así nadie descubre si otro paciente tiene entrevista y la ficha no muestra ruido.
--    Con alcance pero sin clinical.read ni clinical.write responde pending:true, answers:null, answers_hidden:true (la pantalla dice «Sin acceso»).
--  * smyl_interview_intake_patient_done(p_id, p_patient): borra contacto, respuestas y huella del dispositivo de ESA entrevista aceptada
--    (misma operación que smyl_interview_intake_release) tras guardar la historia o al descartar. Permiso: patients.manage (con acceso a la
--    sucursal de la entrevista, igual que release) O clinical.write con alcance clínico sobre el paciente. Idempotente. Con una urgencia
--    sin atender se rechaza (55000), igual que release: primero «Ya la contactamos».
-- Nada entra al expediente aquí: la historia sigue guardándose solo con «Guardar historia» (smyl_save_patient_history).

begin;

create or replace function public.smyl_interview_intake_patient_pending(p_patient uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  -- smyl:mila-pendiente-ficha
  v_tenant uuid := public.smyl_current_tenant();
  v public.smyl_interview_intakes;
  v_can_health boolean;
  v_can_discard boolean;
begin
  if auth.uid() is null or v_tenant is null then
    raise exception using errcode = '42501', message = 'No tienes permiso para ver entrevistas iniciales.';
  end if;
  -- Sin alcance clínico sobre el paciente: misma respuesta que «no hay nada» (no revela si existe entrevista de otro paciente).
  if p_patient is null or not public.smyl_can_access_patient(v_tenant, p_patient, 'clinical') then
    return jsonb_build_object('ok', true, 'pending', false);
  end if;
  select * into v
  from public.smyl_interview_intakes i
  where i.tenant_id = v_tenant and i.linked_patient_id = p_patient and i.status = 'accepted'
    and i.purged_at is null and i.answers is not null
  order by coalesce(i.reviewed_at, i.submitted_at, i.created_at) desc, i.id
  limit 1;
  if not found then
    return jsonb_build_object('ok', true, 'pending', false);
  end if;
  v_can_health := public.smyl_has_permission(v_tenant, 'clinical.read') or public.smyl_has_permission(v_tenant, 'clinical.write');
  if not v_can_health then
    return jsonb_build_object('ok', true, 'pending', true, 'id', v.id, 'submitted_at', v.submitted_at, 'answers', null, 'answers_hidden', true);
  end if;
  v_can_discard := (public.smyl_has_permission(v_tenant, 'patients.manage') and public.smyl_branch_access(v_tenant, v.branch_id))
                   or public.smyl_has_permission(v_tenant, 'clinical.write');
  return jsonb_build_object(
    'ok', true, 'pending', true, 'id', v.id,
    'submitted_at', v.submitted_at, 'reviewed_at', v.reviewed_at, 'retention_expires_at', v.retention_expires_at,
    'privacy_consent_at', v.privacy_consent_at,
    'answers', v.answers, 'answers_hidden', false, 'can_discard', v_can_discard
  );
end;
$$;

create or replace function public.smyl_interview_intake_patient_done(p_id uuid, p_patient uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  -- smyl:mila-pendiente-ficha
  v_tenant uuid := public.smyl_current_tenant();
  v public.smyl_interview_intakes;
  v_manage boolean;
begin
  if auth.uid() is null or v_tenant is null then
    raise exception using errcode = '42501', message = 'No tienes permiso para cerrar entrevistas iniciales.';
  end if;
  v_manage := public.smyl_has_permission(v_tenant, 'patients.manage');
  if not (v_manage
          or (public.smyl_has_permission(v_tenant, 'clinical.write') and public.smyl_can_access_patient(v_tenant, p_patient, 'clinical'))) then
    raise exception using errcode = '42501', message = 'No tienes permiso para cerrar entrevistas iniciales.';
  end if;
  select * into v from public.smyl_interview_intakes where tenant_id = v_tenant and id = p_id for update;
  if not found or v.linked_patient_id is distinct from p_patient or v.status <> 'accepted' then
    raise exception using errcode = 'P0002', message = 'La entrevista no existe o no tienes acceso.';
  end if;
  -- Con solo patients.manage (sin escritura clínica sobre este paciente) rige el mismo alcance de sucursal que release.
  if not (public.smyl_has_permission(v_tenant, 'clinical.write') and public.smyl_can_access_patient(v_tenant, p_patient, 'clinical'))
     and not public.smyl_branch_access(v_tenant, v.branch_id) then
    raise exception using errcode = 'P0002', message = 'La entrevista no existe o no tienes acceso.';
  end if;
  if v.purged_at is null and v.urgent_alert is not null and v.urgent_ack_at is null then
    raise exception using errcode = '55000', message = 'Hay una urgencia sin atender en esta entrevista. Márcala «Ya la contactamos» en «Urgencias» y vuelve a intentarlo.';
  end if;
  if v.purged_at is null then
    update public.smyl_interview_intakes
    set contact = null, answers = null, device_hash = null, purged_at = clock_timestamp(), updated_at = clock_timestamp()
    where id = v.id;
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.smyl_interview_intake_patient_pending(uuid) from public, anon;
revoke all on function public.smyl_interview_intake_patient_done(uuid, uuid) from public, anon;
grant execute on function public.smyl_interview_intake_patient_pending(uuid) to authenticated;
grant execute on function public.smyl_interview_intake_patient_done(uuid, uuid) to authenticated;

comment on function public.smyl_interview_intake_patient_pending(uuid) is
  'Respuestas de una entrevista aceptada de ESTE paciente que aún no pasan al expediente. Sin alcance clínico responde como «no hay»; sin clinical.read/write oculta las respuestas.';
comment on function public.smyl_interview_intake_patient_done(uuid, uuid) is
  'Borra contacto y respuestas de la entrevista aceptada del paciente (tras guardar la historia o al descartar). Idempotente; rechaza con 55000 una urgencia sin atender.';

commit;
