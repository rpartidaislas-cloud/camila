-- SMYL · Consulta fase C: el borrador de un procedimiento se puede retomar.
--
-- Problema (análisis de Consulta, 2026-11-29): para guardar un procedimiento había que dejar TODO completo (la pantalla lo exigía y el
-- servidor validaba el bloque desde el alta), y el bloque de un borrador era de solo lectura. Un dentista no podía guardar a medias ni
-- retomar después. Esta migración mantiene todas las restricciones de FINALIZAR y FIRMAR, y permite guardar a medias.
--
--   * Bloque `v: 4` con `stage`: 'draft' (incompleto) o 'complete'. El servidor LO CALCULA en cada escritura (no se confía en el cliente):
--     'complete' si pasa la validación completa de siempre (`smyl_procedure_block_issue`), 'draft' si no. Los bloques v2 y v3 no cambian.
--   * `smyl_procedure_block_draft_issue`: lo que un borrador SÍ debe cumplir aunque esté incompleto: tipo válido y, en lo que venga
--     escrito, valores coherentes (pieza FDI o zona, presión, cartuchos 1–12, dosis, peso, consentimiento). Lo que falta puede faltar; lo
--     que está mal, no se guarda.
--   * Firmar un bloque v4 exige que esté completo (mensaje con lo que falta). Los consentimientos y el enlace al procedimiento se siguen
--     revisando al firmar, como en la fase 0.
--   * `smyl_update_procedure_note`: ÚNICA vía para cambiar el bloque de un borrador. Exige escritura clínica, alcance sobre el paciente,
--     nota de procedimiento en borrador y la revisión esperada. Las claves que pone el servidor (`execution_id`, plan, propuesta,
--     concepto aceptado) se conservan SIEMPRE tal cual estaban. Sirve también para pasar un borrador anterior (v2/v3) al contrato nuevo.
--     La edición genérica (`smyl_update_clinical_note`) sigue sin poder tocar el bloque.
-- No cambia datos existentes. Idempotente.
begin;

-- Un borrador puede estar incompleto, pero lo escrito debe ser coherente. Null = aceptable como borrador. Nunca lanza.
create or replace function public.smyl_procedure_block_draft_issue(p jsonb)
returns text
language plpgsql
immutable
set search_path = pg_catalog, public
as $$
declare
  v_type text; v_site jsonb; v_tooth text; v_conf_tooth text; v_bp jsonb; v_s numeric; v_d numeric; v_an jsonb;
  v_cart numeric; v_mg numeric; v_max numeric; v_w numeric; v_checks jsonb;
begin
  if p is null or coalesce(jsonb_typeof(p), '') <> 'object' then
    return 'El bloque del procedimiento no es válido.';
  end if;
  if coalesce(public.smyl_json_number(p->'v'), 0) < 4 then
    return 'Un borrador incompleto usa el contrato nuevo del procedimiento.';
  end if;
  v_type := case when jsonb_typeof(p->'type') = 'string' then p->>'type' end;
  if v_type is null or v_type not in ('none', 'anesthesia', 'surgery') then
    return 'El tipo de procedimiento no es válido.';
  end if;

  v_site := p->'site';
  if v_site is not null and jsonb_typeof(v_site) <> 'null' then
    if jsonb_typeof(v_site) <> 'object' then return 'La pieza o la zona no es válida.'; end if;
    v_tooth := case when jsonb_typeof(v_site->'tooth') = 'string' then btrim(v_site->>'tooth') end;
    if v_tooth is not null and v_tooth <> '' then
      if char_length(v_tooth) > 60 or not (
           v_tooth ~* '^(?:[1-4][1-8]|[5-8][1-5])(?:\s*(?:,|;|/|-| y )\s*(?:[1-4][1-8]|[5-8][1-5]))*$'
           or v_tooth = any (array['Cuadrante superior derecho', 'Cuadrante superior izquierdo', 'Cuadrante inferior derecho',
                                   'Cuadrante inferior izquierdo', 'Arcada superior', 'Arcada inferior', 'Boca completa'])) then
        return 'La pieza o la zona no es válida (11 a 48, o 51 a 85 si son temporales).';
      end if;
    end if;
    if (v_site->'confirmed') = 'true'::jsonb then
      v_conf_tooth := case when jsonb_typeof(v_site->'confirmed_tooth') = 'string' then v_site->>'confirmed_tooth' end;
      if v_tooth is null or v_tooth = '' or lower(btrim(coalesce(v_conf_tooth, ''))) is distinct from lower(v_tooth) then
        return 'La pieza cambió después de confirmar el sitio. Confírmalo de nuevo con el paciente.';
      end if;
    end if;
  end if;

  v_checks := p->'checks';
  if v_checks is not null and jsonb_typeof(v_checks) not in ('object', 'null') then return 'Las verificaciones no son válidas.'; end if;

  v_bp := p->'bp';
  if v_bp is not null and jsonb_typeof(v_bp) <> 'null' then
    if jsonb_typeof(v_bp) <> 'object' then return 'La presión arterial no es válida.'; end if;
    v_s := public.smyl_json_number(v_bp->'systolic');
    v_d := public.smyl_json_number(v_bp->'diastolic');
    if v_s is null or v_d is null or v_s <> trunc(v_s) or v_d <> trunc(v_d)
       or v_s not between 50 and 260 or v_d not between 30 and 160 or v_d >= v_s then
      return 'La presión arterial no es válida: revisa que la sistólica sea mayor que la diastólica.';
    end if;
  end if;

  v_an := p->'anesthesia';
  if v_an is not null and jsonb_typeof(v_an) <> 'null' then
    if v_type = 'none' then return 'Un procedimiento sin anestesia no lleva datos de anestesia.'; end if;
    if jsonb_typeof(v_an) <> 'object' then return 'La anestesia no es válida.'; end if;
    if v_an ? 'agent' and (jsonb_typeof(v_an->'agent') is distinct from 'string' or char_length(btrim(v_an->>'agent')) not between 1 and 40) then
      return 'El anestésico no es válido.';
    end if;
    if v_an ? 'cartridges' then
      v_cart := public.smyl_json_number(v_an->'cartridges');
      if v_cart is null or v_cart <> trunc(v_cart) or v_cart not between 1 and 12 then
        return 'Los cartuchos de anestesia deben ser un número entero de 1 a 12.';
      end if;
    end if;
    if v_an ? 'mg' then
      v_mg := public.smyl_json_number(v_an->'mg');
      if v_mg is null or v_mg <= 0 or v_mg > 3000 then return 'La dosis de anestesia no es válida.'; end if;
      v_max := public.smyl_json_number(v_an->'max_mg');
      if v_max is not null and v_mg > v_max and (v_an->'over_max') is distinct from 'true'::jsonb then
        return 'La dosis supera el máximo por peso y no está marcada como excedida.';
      end if;
    end if;
    v_w := public.smyl_json_number(v_an->'weight_kg');
    if v_w is not null and (v_w < 1 or v_w > 400) then return 'El peso del paciente no es válido.'; end if;
  end if;

  if p ? 'informed_consent_id' and jsonb_typeof(p->'informed_consent_id') not in ('string', 'null') then
    return 'El consentimiento vinculado no es válido.';
  end if;
  return null;
end;
$$;

create or replace function public.smyl_note_procedure_guard()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  k text;
  v_block jsonb;
  v_old jsonb;
  v_issue text;
  v_consent text;
  v_execution text;
  v_row public.smyl_procedure_executions;
  v_ver numeric;
  v_edit boolean := false;
  c_uuid constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  c_server_keys constant text[] := array['schema', 'execution_id', 'treatment_id', 'decision_id', 'proposal_id', 'proposal_revision',
                                          'proposal_item_id', 'plan_revision', 'plan_item_id', 'accepted_item'];
begin
  if tg_op = 'INSERT' then
    if new.document ? 'procedure' and jsonb_typeof(new.document->'procedure') is distinct from 'null' then
      v_block := new.document->'procedure';
      v_ver := coalesce(public.smyl_json_number(v_block->'v'), 0);
      if v_ver >= 4 then
        v_issue := public.smyl_procedure_block_draft_issue(v_block);
        if v_issue is not null then raise exception using errcode = '23514', message = v_issue; end if;
        -- El estado lo decide el servidor: completo solo si pasa la validación completa.
        new.document := jsonb_set(new.document, '{procedure,stage}',
          to_jsonb(case when public.smyl_procedure_block_issue(v_block) is null then 'complete' else 'draft' end), true);
      else
        v_issue := public.smyl_procedure_block_issue(v_block);
        if v_issue is not null then raise exception using errcode = '23514', message = v_issue; end if;
      end if;
      v_consent := case when jsonb_typeof(v_block->'informed_consent_id') = 'string' then v_block->>'informed_consent_id' end;
      if v_consent is not null and (v_consent !~* c_uuid or not exists (
           select 1 from public.smyl_informed_consents c
            where c.tenant_id = new.tenant_id and c.patient_id = new.patient_id and c.id = v_consent::uuid and c.revoked_at is null)) then
        raise exception using errcode = '23514', message = 'El consentimiento no está vigente para este paciente.';
      end if;
    end if;
    return new;
  end if;

  if old.status = 'draft' and new.status = 'draft' then
    -- Solo `smyl_update_procedure_note` marca la transacción para editar el bloque (y solo para esta nota).
    v_edit := coalesce(current_setting('smyl.procedure_edit', true), '') = old.id::text;
    foreach k in array array['procedure', 'orthodontics'] loop
      if jsonb_typeof(old.document->k) = 'object' then
        if jsonb_typeof(new.document->k) is null then
          new.document := new.document || jsonb_build_object(k, old.document->k);
        elsif new.document->k is distinct from old.document->k then
          if k = 'procedure' and v_edit then
            v_old := old.document->k; v_block := new.document->k;
            if jsonb_typeof(v_block) <> 'object' then
              raise exception using errcode = '22023', message = 'El bloque del procedimiento no es válido.';
            end if;
            -- Las claves que pone el servidor no se tocan: se restauran tal como estaban.
            foreach v_execution in array c_server_keys loop
              if v_old ? v_execution then v_block := v_block || jsonb_build_object(v_execution, v_old->v_execution);
              else v_block := v_block - v_execution; end if;
            end loop;
            v_issue := public.smyl_procedure_block_draft_issue(v_block);
            if v_issue is not null then raise exception using errcode = '23514', message = v_issue; end if;
            v_consent := case when jsonb_typeof(v_block->'informed_consent_id') = 'string' then v_block->>'informed_consent_id' end;
            if v_consent is not null and (v_consent !~* c_uuid or not exists (
                 select 1 from public.smyl_informed_consents c
                  where c.tenant_id = new.tenant_id and c.patient_id = new.patient_id and c.id = v_consent::uuid and c.revoked_at is null)) then
              raise exception using errcode = '23514', message = 'El consentimiento no está vigente para este paciente.';
            end if;
            v_block := jsonb_set(v_block, '{stage}', to_jsonb(case when public.smyl_procedure_block_issue(v_block) is null then 'complete' else 'draft' end), true);
            new.document := jsonb_set(new.document, '{procedure}', v_block, true);
          else
            raise exception using errcode = '55000', message = 'El bloque del procedimiento de una nota no se modifica. Crea una nota nueva o agrega una adenda.';
          end if;
        end if;
      elsif new.document ? k and jsonb_typeof(new.document->k) is distinct from 'null' then
        raise exception using errcode = '55000', message = 'No se puede agregar un bloque de procedimiento a una nota existente.';
      end if;
    end loop;
  elsif old.status = 'draft' and new.status = 'signed' and jsonb_typeof(new.document->'procedure') = 'object' then
    v_block := new.document->'procedure';
    -- Firmar exige el procedimiento completo (los bloques anteriores ya se validaron completos al guardarse).
    if coalesce(public.smyl_json_number(v_block->'v'), 0) >= 4 then
      v_issue := public.smyl_procedure_block_issue(v_block);
      if v_issue is not null then
        raise exception using errcode = '23514', message = 'El procedimiento está incompleto: ' || v_issue;
      end if;
    end if;
    v_consent := case when jsonb_typeof(v_block->'informed_consent_id') = 'string' then v_block->>'informed_consent_id' end;
    if v_consent is not null and (v_consent !~* c_uuid or not exists (
         select 1 from public.smyl_informed_consents c
          where c.tenant_id = new.tenant_id and c.patient_id = new.patient_id and c.id = v_consent::uuid and c.revoked_at is null)) then
      raise exception using errcode = '23514',
        message = 'El consentimiento informado vinculado ya no está vigente. Registra uno vigente antes de firmar la nota.';
    end if;
    v_execution := case when jsonb_typeof(v_block->'execution_id') = 'string' then v_block->>'execution_id' end;
    if v_execution is not null then
      if v_execution !~* c_uuid then
        raise exception using errcode = '23514', message = 'El procedimiento enlazado no corresponde a esta nota.';
      end if;
      select * into v_row from public.smyl_procedure_executions e where e.tenant_id = new.tenant_id and e.id = v_execution::uuid;
      if not found or v_row.clinical_note_id is distinct from new.id or v_row.patient_id is distinct from new.patient_id then
        raise exception using errcode = '23514', message = 'El procedimiento enlazado no corresponde a esta nota.';
      end if;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists smyl_note_procedure_guard on public.smyl_clinical_notes;
create trigger smyl_note_procedure_guard
  before insert or update on public.smyl_clinical_notes
  for each row execute function public.smyl_note_procedure_guard();

-- Única vía para cambiar el bloque de un borrador de procedimiento (y el texto de la nota en el mismo acto).
create or replace function public.smyl_update_procedure_note(p_note_id uuid, p_expected_revision integer, p_document jsonb)
returns public.smyl_clinical_notes
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_tenant uuid := public.smyl_current_tenant();
  v_row public.smyl_clinical_notes;
begin
  if v_tenant is null or not public.smyl_has_permission(v_tenant, 'clinical.write') then
    raise exception using errcode = '42501', message = 'No tienes permiso para editar notas clínicas.';
  end if;
  select * into v_row from public.smyl_clinical_notes where tenant_id = v_tenant and id = p_note_id for update;
  if not found then raise exception using errcode = 'P0002', message = 'La nota no existe.'; end if;
  if not public.smyl_can_access_patient(v_tenant, v_row.patient_id, 'clinical') then
    raise exception using errcode = '42501', message = 'No tienes acceso clínico a este paciente.';
  end if;
  if v_row.note_type <> 'procedure' or jsonb_typeof(v_row.document->'procedure') is distinct from 'object' then
    raise exception using errcode = '23514', message = 'Esta nota no es de un procedimiento.';
  end if;
  if v_row.status <> 'draft' then
    raise exception using errcode = '23514', message = 'Una nota firmada no puede modificarse; agrega una adenda.';
  end if;
  if v_row.revision <> p_expected_revision then
    raise exception using errcode = '40001', message = 'La nota cambió en otra sesión. Actualiza la ficha.';
  end if;
  if p_document is null or jsonb_typeof(p_document) <> 'object' or jsonb_typeof(p_document->'procedure') is distinct from 'object'
     or octet_length(p_document::text) > 65536 then
    raise exception using errcode = '22023', message = 'La nota clínica no es válida.';
  end if;
  perform set_config('smyl.procedure_edit', p_note_id::text, true);
  update public.smyl_clinical_notes set document = p_document, revision = revision + 1, updated_by = auth.uid(), updated_at = now()
   where tenant_id = v_tenant and id = p_note_id returning * into v_row;
  perform set_config('smyl.procedure_edit', '', true);
  insert into public.smyl_clinical_note_versions(tenant_id, note_id, revision, snapshot, actor_id)
  values (v_tenant, p_note_id, v_row.revision, to_jsonb(v_row) - 'tenant_id', auth.uid());
  return v_row;
end;
$$;

revoke all on function public.smyl_procedure_block_draft_issue(jsonb) from public, anon, authenticated;
revoke all on function public.smyl_note_procedure_guard() from public, anon, authenticated;
revoke all on function public.smyl_update_procedure_note(uuid, integer, jsonb) from public, anon;
grant execute on function public.smyl_update_procedure_note(uuid, integer, jsonb) to authenticated;

commit;
