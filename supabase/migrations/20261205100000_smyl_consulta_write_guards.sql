-- SMYL · Consulta, fase 0: la escritura clínica se valida en el servidor.
--
-- Hallazgos que corrige (revisión crítica de «Consulta», 2026-11-28):
--  1. El bloque `procedure` de una nota (sitio, presión, anestesia, consentimiento) solo lo validaba el navegador: con la API se
--     podía guardar y firmar una nota de procedimiento con datos inventados o quitarle el consentimiento a un borrador.
--  2. La firma no revisaba el consentimiento vinculado ni que el procedimiento enlazado correspondiera a la nota.
--  3. Las adendas no comprobaban el alcance clínico del usuario sobre el paciente.
--  4. smyl_treatment_progress entregaba importes con solo finance.read, sin el alcance financiero (SECURITY DEFINER).
--  5. smyl_compliance_overview contaba como «procedimiento verificado» cualquier nota firmada que tuviera la llave `procedure`.
--
-- Qué hace (aditiva; solo reemplaza funciones y agrega un trigger; no modifica datos ni columnas):
--   * smyl_procedure_block_issue / _valid: contrato del bloque `procedure` (pieza FDI o zona, sitio confirmado, alergias, presión,
--     anestesia coherente, cartuchos enteros 1–12, dosis sobre el máximo marcada). Las notas que declaran `v >= 3` además exigen que
--     la pieza no haya cambiado después de confirmar el sitio y, en cirugía, un consentimiento vinculado. Los bloques anteriores
--     (v < 3) se siguen aceptando mientras haya pantallas en caché.
--   * Trigger smyl_note_procedure_guard sobre smyl_clinical_notes:
--       INSERT: valida el bloque y que el consentimiento (si trae) sea del paciente y siga vigente.
--       UPDATE de borrador: los bloques `procedure` y `orthodontics` son de solo lectura (si el cliente los omite se restauran; si los
--         cambia o agrega uno, se rechaza). Ningún flujo legítimo los modifica: el editor ya los conserva.
--       Firma (borrador -> firmada): el consentimiento vinculado debe seguir vigente y el procedimiento enlazado debe apuntar a esta
--         nota. No altera el documento firmado (el hash se calculó antes).
--   * smyl_add_clinical_note_addendum: exige alcance clínico sobre el paciente de la nota.
--   * smyl_treatment_progress: importes con finance.read + smyl_can_access_finance_patient; agrega `basis`.
--   * smyl_compliance_overview: verified_procedures cuenta solo bloques válidos.
-- Idempotente. No cambia el contrato de las RPC existentes.
begin;

create or replace function public.smyl_json_number(p_value jsonb)
returns numeric
language sql
immutable
set search_path = pg_catalog, public
as $$ select case when jsonb_typeof(p_value) = 'number' then (p_value #>> '{}')::numeric end $$;

-- Devuelve null si el bloque es válido; si no, el motivo en español. Nunca lanza (lo usa también un conteo sobre todas las notas).
create or replace function public.smyl_procedure_block_issue(p jsonb)
returns text
language plpgsql
immutable
set search_path = pg_catalog, public
as $$
declare
  v_type text; v_site jsonb; v_tooth text; v_ver numeric; v_bp jsonb; v_s numeric; v_d numeric;
  v_an jsonb; v_cart numeric; v_mg numeric; v_max numeric; v_w numeric;
begin
  if p is null or coalesce(jsonb_typeof(p), '') <> 'object' then
    return 'El bloque del procedimiento no es válido.';
  end if;
  v_type := case when jsonb_typeof(p->'type') = 'string' then p->>'type' end;
  if v_type is null or v_type not in ('none', 'anesthesia', 'surgery') then
    return 'El tipo de procedimiento no es válido.';
  end if;
  v_ver := coalesce(public.smyl_json_number(p->'v'), 0);

  v_site := p->'site';
  if coalesce(jsonb_typeof(v_site), '') <> 'object' then
    return 'Indica la pieza o la zona del procedimiento.';
  end if;
  v_tooth := case when jsonb_typeof(v_site->'tooth') = 'string' then btrim(v_site->>'tooth') end;
  if v_tooth is null or char_length(v_tooth) not between 1 and 60 then
    return 'Indica la pieza o la zona del procedimiento.';
  end if;
  if not (v_tooth ~* '^(?:[1-4][1-8]|[5-8][1-5])(?:\s*(?:,|;|/|-| y )\s*(?:[1-4][1-8]|[5-8][1-5]))*$'
          or v_tooth = any (array['Cuadrante superior derecho', 'Cuadrante superior izquierdo', 'Cuadrante inferior derecho',
                                  'Cuadrante inferior izquierdo', 'Arcada superior', 'Arcada inferior', 'Boca completa'])) then
    return 'La pieza o la zona no es válida (11 a 48, o 51 a 85 si son temporales).';
  end if;
  if (v_site->'confirmed') is distinct from 'true'::jsonb then
    return 'Confirma el sitio con el paciente antes de guardar.';
  end if;
  if v_ver >= 3 and lower(btrim(coalesce(case when jsonb_typeof(v_site->'confirmed_tooth') = 'string' then v_site->>'confirmed_tooth' end, '')))
                    is distinct from lower(v_tooth) then
    return 'La pieza cambió después de confirmar el sitio. Confírmalo de nuevo con el paciente.';
  end if;
  if (p->'checks'->'allergies_reviewed') is distinct from 'true'::jsonb then
    return 'Confirma que revisaste las alergias del paciente.';
  end if;

  v_bp := p->'bp';
  if coalesce(jsonb_typeof(v_bp), '') = 'object' then
    v_s := public.smyl_json_number(v_bp->'systolic');
    v_d := public.smyl_json_number(v_bp->'diastolic');
    if v_s is null or v_d is null or v_s <> trunc(v_s) or v_d <> trunc(v_d)
       or v_s not between 50 and 260 or v_d not between 30 and 160 or v_d >= v_s then
      return 'La presión arterial no es válida: revisa que la sistólica sea mayor que la diastólica.';
    end if;
  elsif v_bp is not null and jsonb_typeof(v_bp) <> 'null' then
    return 'La presión arterial no es válida.';
  elsif v_type = 'surgery' then
    return 'En una cirugía se registra la presión arterial de hoy.';
  end if;

  v_an := p->'anesthesia';
  if v_type = 'none' then
    if v_an is not null and jsonb_typeof(v_an) <> 'null' then
      return 'Un procedimiento sin anestesia no lleva datos de anestesia.';
    end if;
  elsif v_type = 'anesthesia' and coalesce(jsonb_typeof(v_an), '') <> 'object' then
    return 'Registra la anestesia utilizada.';
  end if;
  if coalesce(jsonb_typeof(v_an), '') = 'object' then
    if jsonb_typeof(v_an->'agent') is distinct from 'string' or char_length(btrim(v_an->>'agent')) not between 1 and 40 then
      return 'Indica el anestésico que se usó.';
    end if;
    v_cart := public.smyl_json_number(v_an->'cartridges');
    if v_cart is null or v_cart <> trunc(v_cart) or v_cart not between 1 and 12 then
      return 'Los cartuchos de anestesia deben ser un número entero de 1 a 12.';
    end if;
    v_mg := public.smyl_json_number(v_an->'mg');
    if v_mg is null or v_mg <= 0 or v_mg > 3000 then
      return 'La dosis de anestesia no es válida.';
    end if;
    v_w := public.smyl_json_number(v_an->'weight_kg');
    if v_w is not null and (v_w < 1 or v_w > 400) then
      return 'El peso del paciente no es válido.';
    end if;
    v_max := public.smyl_json_number(v_an->'max_mg');
    if v_max is not null and v_mg > v_max and (v_an->'over_max') is distinct from 'true'::jsonb then
      return 'La dosis supera el máximo por peso y no está marcada como excedida.';
    end if;
  end if;

  if v_type = 'surgery' and v_ver >= 3 and jsonb_typeof(p->'informed_consent_id') is distinct from 'string' then
    return 'Vincula un consentimiento informado vigente antes de registrar una cirugía.';
  end if;
  return null;
end;
$$;

create or replace function public.smyl_procedure_block_valid(p jsonb)
returns boolean
language sql
immutable
set search_path = pg_catalog, public
as $$ select p is not null and coalesce(jsonb_typeof(p), '') = 'object' and public.smyl_procedure_block_issue(p) is null $$;

create or replace function public.smyl_note_procedure_guard()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  k text;
  v_block jsonb;
  v_issue text;
  v_consent text;
  v_execution text;
  v_row public.smyl_procedure_executions;
  c_uuid constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
begin
  if tg_op = 'INSERT' then
    if new.document ? 'procedure' and jsonb_typeof(new.document->'procedure') is distinct from 'null' then
      v_block := new.document->'procedure';
      v_issue := public.smyl_procedure_block_issue(v_block);
      if v_issue is not null then
        raise exception using errcode = '23514', message = v_issue;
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
    foreach k in array array['procedure', 'orthodontics'] loop
      if jsonb_typeof(old.document->k) = 'object' then
        if jsonb_typeof(new.document->k) is null then
          new.document := new.document || jsonb_build_object(k, old.document->k);
        elsif new.document->k is distinct from old.document->k then
          raise exception using errcode = '55000', message = 'El bloque del procedimiento de una nota no se modifica. Crea una nota nueva o agrega una adenda.';
        end if;
      elsif new.document ? k and jsonb_typeof(new.document->k) is distinct from 'null' then
        raise exception using errcode = '55000', message = 'No se puede agregar un bloque de procedimiento a una nota existente.';
      end if;
    end loop;
  elsif old.status = 'draft' and new.status = 'signed' and jsonb_typeof(new.document->'procedure') = 'object' then
    v_block := new.document->'procedure';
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

-- Adenda: además del permiso, el alcance clínico del usuario sobre el paciente de la nota.
create or replace function public.smyl_add_clinical_note_addendum(p_note_id uuid, p_content text, p_reason text)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare v_tenant uuid := public.smyl_current_tenant(); v_id uuid; v_patient uuid;
begin
  if v_tenant is null or not public.smyl_has_permission(v_tenant, 'clinical.approve') then
    raise exception using errcode = '42501', message = 'No tienes permiso para agregar adendas.';
  end if;
  select n.patient_id into v_patient from public.smyl_clinical_notes n where n.tenant_id = v_tenant and n.id = p_note_id and n.status = 'signed';
  if v_patient is null then
    raise exception using errcode = '23514', message = 'Las adendas solo pueden agregarse a notas firmadas.';
  end if;
  if not public.smyl_can_access_patient(v_tenant, v_patient, 'clinical') then
    raise exception using errcode = '42501', message = 'El paciente queda fuera del alcance clínico de tu rol.';
  end if;
  insert into public.smyl_clinical_note_addenda(tenant_id, note_id, content, reason, created_by)
  values (v_tenant, p_note_id, btrim(p_content), btrim(p_reason), auth.uid()) returning id into v_id;
  return v_id;
end;
$$;

-- Avance del tratamiento: igual que 20261201500000, con alcance financiero y `basis`.
create or replace function public.smyl_treatment_progress(p_patient_id uuid, p_treatment_id uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path to 'pg_catalog', 'public'
as $function$
declare
  v_tenant uuid := public.smyl_current_tenant();
  v_fin boolean;
  v_result jsonb;
begin
  if v_tenant is null or not public.smyl_has_permission(v_tenant, 'proposal.read')
     or not public.smyl_can_access_patient(v_tenant, p_patient_id, 'clinical') then
    return null;
  end if;
  -- Los importes exigen el permiso de finanzas Y el alcance financiero del paciente (la misma regla que la RLS de cargos).
  v_fin := public.smyl_has_permission(v_tenant, 'finance.read') and public.smyl_can_access_finance_patient(v_tenant, p_patient_id);

  with r as (
    select c.proposal_id as pid, c.proposal_item_id as iid, max(c.concept) as label, sum(c.quantity) as qty, sum(c.total_amount) as amount,
           sum(coalesce((select sum(x.amount) from public.smyl_finance_payment_allocations x where x.tenant_id = c.tenant_id and x.charge_id = c.id), 0)
             - coalesce((select sum(rf.amount) from public.smyl_finance_refund_allocations rf where rf.tenant_id = c.tenant_id and rf.charge_id = c.id), 0)) as paid,
           (select count(*) from public.smyl_appointment_quote_links l join public.smyl_appointments a on a.id = l.appointment_id and a.tenant_id = l.tenant_id
             where l.tenant_id = v_tenant and l.proposal_id = c.proposal_id and l.proposal_item_id = c.proposal_item_id and a.status = 'completed')::integer as done,
           (select count(*) from public.smyl_appointment_quote_links l join public.smyl_appointments a on a.id = l.appointment_id and a.tenant_id = l.tenant_id
             where l.tenant_id = v_tenant and l.proposal_id = c.proposal_id and l.proposal_item_id = c.proposal_item_id and a.status not in ('completed', 'cancelled', 'no_show'))::integer as scheduled
      from public.smyl_finance_charges c
      join public.smyl_proposals p on p.tenant_id = c.tenant_id and p.id = c.proposal_id
     where c.tenant_id = v_tenant and c.patient_id = p_patient_id and c.status <> 'voided' and c.proposal_item_id is not null
       and (p_treatment_id is null or (to_jsonb(p)->>'treatment_id') = p_treatment_id::text)
     group by c.proposal_id, c.proposal_item_id
  )
  -- basis: de dónde sale «realizado». Hoy son citas completadas ligadas al concepto (un hecho de agenda, no clínico); la fase 1 lo
  -- reemplaza por realizaciones firmadas.
  select jsonb_build_object(
    'basis', 'appointments',
    'concepts', coalesce((select jsonb_agg(jsonb_build_object(
        'proposal_id', pid, 'item_id', iid, 'label', label, 'quantity', qty, 'done', least(done, qty), 'scheduled', scheduled,
        'amount', case when v_fin then amount end, 'paid', case when v_fin then paid end) order by label) from r), '[]'::jsonb),
    'totals', jsonb_build_object(
      'units', coalesce((select sum(qty) from r), 0),
      'done', coalesce((select sum(least(done, qty)) from r), 0),
      'charged', case when v_fin then coalesce((select sum(amount) from r), 0) end,
      'paid', case when v_fin then coalesce((select sum(paid) from r), 0) end,
      'due', case when v_fin then greatest(coalesce((select sum(amount) from r), 0) - coalesce((select sum(paid) from r), 0), 0) end,
      'realized_value', case when v_fin then round(coalesce((select sum(case when qty > 0 then amount * least(done, qty) / qty else 0 end) from r), 0), 2) end))
  into v_result;
  return v_result;
end;
$function$;

-- Resumen de cumplimiento: igual que 20261126200000; `verified_procedures` solo cuenta bloques válidos.
create or replace function public.smyl_compliance_overview(p_from date default null, p_to date default null)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_tenant uuid := public.smyl_current_tenant();
  v_from timestamptz := coalesce(p_from, (current_date - interval '12 months')::date)::timestamptz;
  v_to timestamptz := (coalesce(p_to, current_date) + 1)::timestamptz;
  v_steril jsonb; v_rpbi jsonb; v_items jsonb; v_activity jsonb := '{}'::jsonb;
  v_signed int := 0; v_draft int := 0; v_verified int := 0; v_consents int := 0; v_revoked int := 0; v_visits int := 0;
begin
  if v_tenant is null or not public.smyl_has_permission(v_tenant, 'clinical.read') then
    raise exception using errcode = '42501', message = 'No tienes permiso para consultar el cumplimiento del consultorio.';
  end if;

  select jsonb_build_object(
    'cycles', (select count(*) from public.smyl_sterilization_logs where tenant_id = v_tenant and kind = 'cycle' and occurred_at >= v_from and occurred_at < v_to),
    'bio_tests', (select count(*) from public.smyl_sterilization_logs where tenant_id = v_tenant and kind = 'biological_test' and occurred_at >= v_from and occurred_at < v_to),
    'last_cycle_at', (select max(occurred_at) from public.smyl_sterilization_logs where tenant_id = v_tenant and kind = 'cycle'),
    'last_bio_at', (select max(occurred_at) from public.smyl_sterilization_logs where tenant_id = v_tenant and kind = 'biological_test'),
    'last_bio_result', (select bio_result from public.smyl_sterilization_logs where tenant_id = v_tenant and kind = 'biological_test' order by occurred_at desc limit 1),
    'positives', (select count(*) from public.smyl_sterilization_logs where tenant_id = v_tenant and bio_result = 'positive' and occurred_at >= v_from and occurred_at < v_to),
    'recent', coalesce((select jsonb_agg(to_jsonb(r) order by r.occurred_at desc) from (
        select id, kind, occurred_at, device, temperature_c, minutes, indicator_ok, bio_result, notes
          from public.smyl_sterilization_logs where tenant_id = v_tenant and occurred_at >= v_from and occurred_at < v_to
         order by occurred_at desc limit 40) r), '[]'::jsonb))
  into v_steril;

  select jsonb_build_object(
    'collections', (select count(*) from public.smyl_rpbi_logs where tenant_id = v_tenant and collected_at >= v_from::date and collected_at < v_to::date),
    'kg', (select coalesce(sum(kg), 0) from public.smyl_rpbi_logs where tenant_id = v_tenant and collected_at >= v_from::date and collected_at < v_to::date),
    'last_at', (select max(collected_at) from public.smyl_rpbi_logs where tenant_id = v_tenant),
    'recent', coalesce((select jsonb_agg(to_jsonb(r) order by r.collected_at desc) from (
        select id, collected_at, company, manifest, kg, notes
          from public.smyl_rpbi_logs where tenant_id = v_tenant and collected_at >= v_from::date and collected_at < v_to::date
         order by collected_at desc limit 40) r), '[]'::jsonb))
  into v_rpbi;

  select coalesce(jsonb_agg(jsonb_build_object('key', item_key, 'status', status, 'reference', reference, 'valid_until', valid_until, 'notes', notes, 'updated_at', updated_at)), '[]'::jsonb)
    into v_items from public.smyl_compliance_items where tenant_id = v_tenant;

  select count(*) filter (where status = 'signed' and signed_at >= v_from and signed_at < v_to),
         count(*) filter (where status = 'draft' and created_at >= v_from and created_at < v_to),
         count(*) filter (where status = 'signed' and signed_at >= v_from and signed_at < v_to and public.smyl_procedure_block_valid(document->'procedure'))
    into v_signed, v_draft, v_verified from public.smyl_clinical_notes where tenant_id = v_tenant;
  if to_regclass('public.smyl_informed_consents') is not null then
    execute 'select count(*) filter (where signed_at >= $2 and signed_at < $3), count(*) filter (where revoked_at >= $2 and revoked_at < $3) from public.smyl_informed_consents where tenant_id = $1'
      into v_consents, v_revoked using v_tenant, v_from, v_to;
  end if;
  select count(*) into v_visits from public.smyl_appointments
   where tenant_id = v_tenant and status in ('completed', 'in_progress', 'arrived') and starts_at >= v_from and starts_at < v_to;

  v_activity := jsonb_build_object('signed_notes', v_signed, 'draft_notes', v_draft, 'verified_procedures', v_verified,
                                   'consents_signed', v_consents, 'consents_revoked', v_revoked, 'visits', v_visits);
  return jsonb_build_object('from', v_from::date, 'to', (v_to - interval '1 day')::date, 'sterilization', v_steril, 'rpbi', v_rpbi, 'items', v_items, 'activity', v_activity);
end;
$$;

revoke all on function public.smyl_json_number(jsonb) from public, anon, authenticated;
revoke all on function public.smyl_procedure_block_issue(jsonb) from public, anon, authenticated;
revoke all on function public.smyl_procedure_block_valid(jsonb) from public, anon, authenticated;
revoke all on function public.smyl_note_procedure_guard() from public, anon, authenticated;
revoke all on function public.smyl_add_clinical_note_addendum(uuid, text, text) from public, anon;
revoke all on function public.smyl_treatment_progress(uuid, uuid) from public, anon;
revoke all on function public.smyl_compliance_overview(date, date) from public, anon;
grant execute on function public.smyl_add_clinical_note_addendum(uuid, text, text) to authenticated;
grant execute on function public.smyl_treatment_progress(uuid, uuid) to authenticated;
grant execute on function public.smyl_compliance_overview(date, date) to authenticated;

commit;
