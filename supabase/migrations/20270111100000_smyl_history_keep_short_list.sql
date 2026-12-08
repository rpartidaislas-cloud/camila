-- SMYL · Alergias: una sola fuente. Al confirmar un antecedente propuesto, no se pierden los nombres de la lista corta.
--
-- Problema: el documento de la historia guarda las alergias (y condiciones y medicamentos) dos veces: la lista corta heredada
-- (`allergies`, solo nombres) y los registros con detalle (`allergy_records`). `smyl_decide_history_proposal` (última definición:
-- 20261205190000) rehacía la lista corta SOLO desde los registros. En un documento viejo que solo tenía la lista corta
-- (allergies = ['penicilina'], allergy_records = []), confirmar «látex» dejaba allergies = ['látex']: la penicilina dejaba de verse.
--
-- Cambio: (1) si ya hay un registro con ese nombre pero sin detalle, se completa con el detalle confirmado (antes se descartaba);
-- (2) después de agregar el registro, los nombres de la lista corta que no están en los registros se agregan como registros sin
-- detalle. Nada se borra: la función solo agrega o completa. Mismo cuerpo, permisos, alcance y política que 20261205190000; solo cambia ese
-- paso. La ficha (smyl-history-model.js) hace la misma unión al leer, así que la vista ya no depende de que esta migración esté aplicada.
--
-- Aplicar a mano en el SQL Editor de SMYL. Idempotente (create or replace de una función).
begin;

create or replace function public.smyl_decide_history_proposal(p_id uuid, p_decision text, p_note text default '', p_acknowledge_self boolean default false)
returns public.smyl_history_proposals
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_tenant uuid := public.smyl_current_tenant();
  v_row public.smyl_history_proposals;
  v_note text := left(btrim(coalesce(p_note, '')), 500);
  v_self boolean; v_policy text;
  v_doc jsonb; v_rev integer := 0; v_clean jsonb; v_list jsonb; v_names text; v_key text; v_flag text; v_status text; v_text text; v_saved integer;
begin
  if p_decision not in ('confirm', 'reject') then raise exception using errcode = '22023', message = 'La decisión no es válida.'; end if;
  select * into v_row from public.smyl_history_proposals where tenant_id = v_tenant and id = p_id for update;
  if not found then raise exception using errcode = 'P0002', message = 'La propuesta no existe.'; end if;
  if not public.smyl_has_permission(v_tenant, 'clinical.approve') or not public.smyl_can_access_patient(v_tenant, v_row.patient_id, 'clinical') then
    raise exception using errcode = '42501', message = 'No tienes permiso para decidir sobre este cambio.';
  end if;
  if v_row.status <> 'proposed' then raise exception using errcode = '23514', message = 'La propuesta ya fue decidida.'; end if;
  if p_decision = 'reject' then
    update public.smyl_history_proposals set status = 'rejected', decided_by = auth.uid(), decided_at = now(), decision_note = v_note
     where tenant_id = v_tenant and id = p_id returning * into v_row;
    return v_row;
  end if;
  if not public.smyl_has_permission(v_tenant, 'clinical.write') then
    raise exception using errcode = '42501', message = 'Para confirmar necesitas permiso de edición clínica.';
  end if;
  -- Confirmar lo que uno mismo propuso depende de la POLÍTICA de la clínica, nunca del «origen» declarado por el navegador.
  v_self := v_row.proposed_by = auth.uid();
  if v_self then
    v_policy := coalesce((select p.history_proposal_review from public.smyl_clinical_policies p where p.tenant_id = v_tenant), 'self_confirm');
    if v_policy = 'double_review' then
      raise exception using errcode = '42501', message = 'La política de la clínica exige que otra persona confirme este cambio.';
    end if;
    if not coalesce(p_acknowledge_self, false) then
      raise exception using errcode = '42501', message = 'Estás confirmando un cambio que tú mismo propusiste. Confírmalo de forma explícita.';
    end if;
  end if;

  if v_row.target = 'history' then
    perform pg_advisory_xact_lock(hashtextextended(v_tenant::text || ':' || v_row.patient_id::text || ':history', 0));
    select h.revision, h.document into v_rev, v_doc from public.smyl_patient_histories h where h.tenant_id = v_tenant and h.patient_id = v_row.patient_id;
    if not found then v_rev := 0; v_doc := '{}'::jsonb; end if;
    v_clean := public.smyl_history_record_clean(v_row.field, v_row.payload);
    v_key := case v_row.field when 'allergy_records' then 'substance' else 'name' end;
    v_list := coalesce(v_doc -> v_row.field, '[]'::jsonb);
    if jsonb_typeof(v_list) <> 'array' then v_list := '[]'::jsonb; end if;
    -- Un registro con el mismo nombre que solo trae el nombre (sin reacción, gravedad, dosis…) se completa con el detalle confirmado.
    select coalesce(jsonb_agg(case when jsonb_typeof(e) = 'object' and lower(btrim(e ->> v_key)) = lower(v_clean ->> v_key)
                                    and not exists (select 1 from jsonb_each_text(e) kv where kv.key <> v_key and btrim(coalesce(kv.value, '')) <> '')
                               then v_clean else e end order by i), '[]'::jsonb)
      into v_list from jsonb_array_elements(v_list) with ordinality x(e, i);
    if not exists (select 1 from jsonb_array_elements(v_list) e where lower(btrim(e ->> v_key)) = lower(v_clean ->> v_key)) then
      v_list := v_list || jsonb_build_array(v_clean);
    end if;
    -- smyl:conserva-lista-corta · un nombre que solo está en la lista corta (documento viejo) se agrega como registro sin detalle,
    -- para que al confirmar un registro nuevo no desaparezca de la vista (antes la lista corta se rehacía solo desde los registros).
    v_flag := case v_row.field when 'allergy_records' then 'allergies' when 'condition_records' then 'conditions' else 'medications' end;
    if jsonb_typeof(v_doc -> v_flag) = 'array' then
      select v_list || coalesce(jsonb_agg(jsonb_build_object(v_key, s.n)), '[]'::jsonb) into v_list
        from (select min(btrim(e #>> '{}')) as n
                from jsonb_array_elements(v_doc -> v_flag) e
               where jsonb_typeof(e) = 'string' and btrim(e #>> '{}') <> ''
               group by lower(btrim(e #>> '{}'))) s
       where not exists (select 1 from jsonb_array_elements(v_list) r where lower(btrim(r ->> v_key)) = lower(s.n));
    end if;
    v_doc := v_doc || jsonb_build_object(v_row.field, v_list);
    -- Lista corta heredada (alergias/condiciones/medicamentos) y estado: se mantienen en sincronía con los registros.
    v_flag := case v_row.field when 'allergy_records' then 'allergies' when 'condition_records' then 'conditions' else 'medications' end;
    select coalesce(jsonb_agg(e ->> v_key), '[]'::jsonb) into v_list from jsonb_array_elements(v_doc -> v_row.field) e where coalesce(e ->> v_key, '') <> '';
    v_doc := v_doc || jsonb_build_object(v_flag, v_list, v_flag || '_status', 'yes');
    v_saved := (public.smyl_save_patient_history(v_row.patient_id, v_rev, v_doc)).revision;
  else
    perform pg_advisory_xact_lock(hashtextextended(v_tenant::text || ':' || v_row.patient_id::text || ':background', 0));
    select b.revision, b.document into v_rev, v_doc from public.smyl_patient_clinical_background b where b.tenant_id = v_tenant and b.patient_id = v_row.patient_id;
    if not found then v_rev := 0; v_doc := '{}'::jsonb; end if;
    v_text := coalesce(v_doc ->> v_row.field, '');
    v_text := case when v_text = '' then '' else v_text || E'\n' end || to_char(now() at time zone 'utc', 'YYYY-MM-DD') || ': ' || (v_row.payload ->> 'text');
    v_doc := v_doc || jsonb_build_object(v_row.field, left(v_text, 3000));
    v_saved := public.smyl_save_clinical_background(v_row.patient_id, v_rev, v_doc);
  end if;

  update public.smyl_history_proposals set status = 'confirmed', decided_by = auth.uid(), decided_at = now(), decision_note = v_note, applied_revision = v_saved, self_confirmed = v_self
   where tenant_id = v_tenant and id = p_id returning * into v_row;
  return v_row;
end;
$$;

revoke all on function public.smyl_decide_history_proposal(uuid, text, text, boolean) from public, anon;
grant execute on function public.smyl_decide_history_proposal(uuid, text, text, boolean) to authenticated;

commit;
