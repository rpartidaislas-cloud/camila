-- SMYL · Simulador de sonrisa: texto de autorización sim-consent-v2 (OpenAI y Anthropic).
--
-- El análisis previo de la foto (fase 3) también procesa el recorte con Anthropic, así que el texto firmado debe nombrarlo.
-- Reemplaza smyl_record_simulation_consent (misma firma, mismo cuerpo, mismos permisos) agregando la huella de sim-consent-v2 y
-- conservando la de sim-consent-v1 (las firmas ya guardadas no cambian). create or replace: idempotente. NO edita la migración 20261216100000.
-- Huella v2 = SHA-256 (UTF-8) del texto exacto de smyl-sim-consent.js (constante TEXT).
-- Se aplica a mano en el SQL Editor de SMYL, después de 20261217100000 y antes de desplegar la función `claude` de la fase 3.

begin;

create or replace function public.smyl_record_simulation_consent(
  p_signer_name text, p_signer_role text, p_text_version text, p_document_sha256 text,
  p_signature_png text, p_signature_sha256 text, p_patient_id uuid default null)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_tenant uuid := public.smyl_current_tenant();
  v_actor uuid := auth.uid();
  v_id uuid;
  v_png_hash text;
  -- Versión del texto → huella SHA-256 (UTF-8) del texto exacto que se mostró. Una versión nueva del texto agrega una fila aquí.
  v_expected_doc text := case p_text_version
    when 'sim-consent-v1' then '8de4889b4f93e3b1ff8bd8c11f793794e63e44ab61889401fd075f999d1bad22'
    when 'sim-consent-v2' then '181ef761b29a57a1302b6fab66b94ef4de0a92191d359085b900d614d888273a'
    else null end;
begin
  if v_actor is null or v_tenant is null or not public.camila_es_miembro(v_tenant) then
    raise exception using errcode = '42501', message = 'No tienes permiso para registrar autorizaciones del simulador.';
  end if;
  if p_patient_id is not null and not (
       exists (select 1 from public.camila_pacientes where tenant_id = v_tenant and id = p_patient_id)
       and public.smyl_can_access_patient(v_tenant, p_patient_id, 'patients')) then
    raise exception using errcode = '42501', message = 'No tienes acceso a este paciente.';
  end if;
  if char_length(btrim(coalesce(p_signer_name, ''))) not between 2 and 120
     or coalesce(p_signer_role, '') not in ('paciente', 'tutor')
     or coalesce(p_text_version, '') !~ '^[A-Za-z0-9._-]{1,40}$'
     or coalesce(p_document_sha256, '') !~ '^[a-f0-9]{64}$'
     or coalesce(p_signature_sha256, '') !~ '^[a-f0-9]{64}$' then
    raise exception using errcode = '22023', message = 'Faltan datos de la autorización o no son válidos.';
  end if;
  if v_expected_doc is null or p_document_sha256 is distinct from v_expected_doc then
    raise exception using errcode = '22023', message = 'El texto de la autorización no corresponde a una versión válida. Actualiza la página.';
  end if;
  if coalesce(p_signature_png, '') !~ '^data:image/png;base64,iVBORw0KGgo[A-Za-z0-9+/=]+$'
     or char_length(p_signature_png) not between 300 and 400000 then
    raise exception using errcode = '22023', message = 'La firma no es válida. Vuelve a firmar.';
  end if;
  -- La huella declarada debe ser la de los bytes del PNG recibido (no se acepta una huella ajena a la imagen).
  begin
    v_png_hash := encode(sha256(decode(substr(p_signature_png, char_length('data:image/png;base64,') + 1), 'base64')), 'hex');
  exception when others then
    raise exception using errcode = '22023', message = 'La firma no es válida. Vuelve a firmar.';
  end;
  if v_png_hash is distinct from p_signature_sha256 then
    raise exception using errcode = '22023', message = 'La huella de la firma no coincide con la imagen. Vuelve a firmar.';
  end if;
  -- Freno sencillo contra abuso: cada fila pesa hasta 400 KB.
  if (select count(*) from public.smyl_simulation_consents c
       where c.tenant_id = v_tenant and c.created_by = v_actor and c.created_at > now() - interval '1 hour') >= 60 then
    raise exception using errcode = '54000', message = 'Demasiadas firmas en poco tiempo. Espera unos minutos.';
  end if;

  insert into public.smyl_simulation_consents (tenant_id, patient_id, signer_name, signer_role, method, text_version,
    document_sha256, signature_png, signature_sha256, created_by)
  values (v_tenant, p_patient_id, btrim(p_signer_name), p_signer_role, 'firma_en_pantalla', p_text_version,
    p_document_sha256, p_signature_png, p_signature_sha256, v_actor)
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.smyl_record_simulation_consent(text, text, text, text, text, text, uuid) from public, anon;
grant execute on function public.smyl_record_simulation_consent(text, text, text, text, text, text, uuid) to authenticated;

commit;
