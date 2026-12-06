-- Consulta · cuenta por cobrar lista al cerrar la consulta.
-- Al guardar la consulta, smyl_post_consulta_charges deja un cargo ABIERTO por cada servicio realizado en la cita.
--   * Precio siempre de catálogo: el de la sucursal de la cita (smyl_service_branch_prices) o, si no hay, smyl_services.reference_price.
--     IVA y datos fiscales (service_snapshot) iguales a los de smyl_post_charge. No cobra, no descuenta, no edita precios:
--     descuentos y ajustes se quedan en Cobros.
--   * Lo puede llamar quien tenga clinical.write (o finance.manage) con acceso clínico al paciente y a esa fila de agenda,
--     aunque NO tenga permiso de Cobros. Para eso el guard de alcance financiero deja pasar SOLO el insert de un cargo
--     con origin = 'consulta' y el ajuste local smyl.consulta_charge = '1' (que sólo fija esta función) (la columna sólo la escribe esta función; los usuarios no tienen insert directo en la tabla).
--   * Nunca cobra doble: bloqueo por cita + índice único parcial (tenant, cita, servicio) para cargos de consulta no anulados,
--     y si ya hay un cargo vigente de esa cita y servicio (de consulta o capturado en Cobros) devuelve 'exists'.
--   * No crea cargo si la cita está ligada a una cotización que ya cubre ese servicio ('covered'), si se cerró «sin cargo»
--     ('no_charge') o si el servicio no tiene precio mayor a cero ('no_price').
-- Aditiva e idempotente. No modifica smyl_post_charge ni datos existentes.
begin;

alter table public.smyl_finance_charges add column if not exists origin text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'smyl_finance_charges_origin_check' and conrelid = 'public.smyl_finance_charges'::regclass) then
    alter table public.smyl_finance_charges add constraint smyl_finance_charges_origin_check check (origin is null or origin = 'consulta');
  end if;
end $$;

create unique index if not exists smyl_finance_charges_consulta_once_idx
  on public.smyl_finance_charges (tenant_id, appointment_id, service_id)
  where origin = 'consulta' and status <> 'voided';

-- Guard de alcance financiero: igual que antes, salvo que deja pasar el INSERT de un cargo de consulta
-- (la función de consulta ya validó permiso clínico y alcance sobre el paciente y la cita).
create or replace function public.smyl_guard_finance_scope_write() returns trigger
language plpgsql security definer set search_path=pg_catalog,public as $$
declare v_patient uuid; v_branch uuid;
begin
  if auth.role()='service_role' then return new; end if;
  if tg_op='INSERT' and tg_table_name='smyl_finance_charges' then
    if new.origin='consulta' and coalesce(current_setting('smyl.consulta_charge', true),'')='1' then return new; end if;
  end if;
  if tg_table_name in ('smyl_finance_charges','smyl_finance_payments','smyl_proposal_charge_batches') then
    v_patient:=new.patient_id; v_branch:=new.branch_id;
  elsif tg_table_name in ('smyl_patient_fiscal_profiles','smyl_cfdi_drafts') then
    v_patient:=new.patient_id;
  elsif tg_table_name='smyl_cash_sessions' then
    v_branch:=new.branch_id;
  elsif tg_table_name in ('smyl_finance_payment_allocations','smyl_finance_refunds','smyl_finance_receipts') then
    select p.patient_id,p.branch_id into v_patient,v_branch from public.smyl_finance_payments p
    where p.tenant_id=new.tenant_id and p.id=new.payment_id;
  elsif tg_table_name='smyl_finance_refund_allocations' then
    select c.patient_id,c.branch_id into v_patient,v_branch from public.smyl_finance_charges c
    where c.tenant_id=new.tenant_id and c.id=new.charge_id;
  elsif tg_table_name='smyl_cash_adjustments' then
    select s.branch_id into v_branch from public.smyl_cash_sessions s
    where s.tenant_id=new.tenant_id and s.id=new.cash_session_id;
  elsif tg_table_name='smyl_cfdi_cancellation_plans' then
    select d.patient_id into v_patient from public.smyl_cfdi_drafts d
    where d.tenant_id=new.tenant_id and d.id=new.draft_id;
  elsif tg_table_name in ('smyl_finance_sequences','smyl_issuer_fiscal_profiles','smyl_cfdi_pac_readiness') then
    if public.smyl_effective_scope(new.tenant_id,'finance')<>'clinic' then
      raise exception using errcode='42501',message='La configuración financiera global requiere alcance de toda la clínica.';
    end if;
  end if;
  if v_patient is not null and not public.smyl_can_access_finance_patient(new.tenant_id,v_patient,v_branch) then
    raise exception using errcode='42501',message='El movimiento queda fuera del alcance financiero de tu rol.';
  end if;
  if v_patient is null and v_branch is not null and not public.smyl_can_access_finance_branch(new.tenant_id,v_branch) then
    raise exception using errcode='42501',message='La caja queda fuera del alcance financiero de tu rol.';
  end if;
  return new;
end $$;

create or replace function public.smyl_post_consulta_charges(p_appointment_id uuid, p_service_ids uuid[], p_idempotency_key uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_tenant uuid := public.smyl_current_tenant();
  v_appt public.smyl_appointments;
  v_service public.smyl_services;
  v_sid uuid;
  v_n integer;
  v_see boolean;
  v_no_charge boolean;
  v_has_link boolean;
  v_link_unknown boolean;
  v_covered boolean;
  v_existing public.smyl_finance_charges;
  v_price numeric(12,2);
  v_base numeric(12,2);
  v_tax numeric(12,2);
  v_key uuid;
  v_snapshot jsonb;
  v_id uuid;
  v_status text;
  v_out jsonb := '[]'::jsonb;
  v_item jsonb;
begin
  if v_tenant is null
     or not (public.smyl_has_permission(v_tenant, 'clinical.write') or public.smyl_has_permission(v_tenant, 'finance.manage')) then
    raise exception using errcode = '42501', message = 'No tienes permiso para dejar listos los cargos de la consulta.';
  end if;
  if p_appointment_id is null or p_idempotency_key is null then
    raise exception using errcode = '22023', message = 'Falta la cita o la clave de la operación.';
  end if;
  v_n := coalesce(array_length(p_service_ids, 1), 0);
  if v_n < 1 or v_n > 10 then
    raise exception using errcode = '22023', message = 'Indica de 1 a 10 servicios realizados.';
  end if;
  if exists (select 1 from unnest(p_service_ids) s where s is null)
     or (select count(distinct s) from unnest(p_service_ids) s) <> v_n then
    raise exception using errcode = '22023', message = 'Hay servicios repetidos o vacíos.';
  end if;

  select * into v_appt from public.smyl_appointments where tenant_id = v_tenant and id = p_appointment_id;
  if not found or v_appt.patient_id is null
     or not public.smyl_can_access_patient(v_tenant, v_appt.patient_id, 'clinical')
     or not public.smyl_can_access_schedule_row(v_tenant, v_appt.branch_id, v_appt.professional_id, v_appt.patient_id) then
    raise exception using errcode = '42501', message = 'No tienes acceso a esta cita.';
  end if;

  -- Ventana: misma que «Citas atendidas sin cobrar» (últimos 14 días) y nada después de hoy (hora de la clínica).
  if v_appt.starts_at is null
     or v_appt.starts_at < now() - interval '14 days'
     or (v_appt.starts_at at time zone 'America/Mexico_City')::date > (now() at time zone 'America/Mexico_City')::date then
    raise exception using errcode = '23514', message = 'Sólo se dejan cargos en citas de los últimos 14 días y no posteriores a hoy.';
  end if;

  -- Un solo cierre a la vez por cita: lo decidido abajo no puede cruzarse con otra llamada.
  perform pg_advisory_xact_lock(hashtextextended('smyl_consulta_cargos:' || p_appointment_id::text, 0));
  select * into v_appt from public.smyl_appointments where tenant_id = v_tenant and id = p_appointment_id;
  if v_appt.status not in ('arrived', 'in_progress', 'completed') then
    raise exception using errcode = '23514', message = 'Sólo se dejan cargos en citas donde el paciente ya llegó o la consulta terminó.';
  end if;

  v_see := public.smyl_has_permission(v_tenant, 'finance.read')
           and public.smyl_can_access_finance_patient(v_tenant, v_appt.patient_id, v_appt.branch_id);
  v_no_charge := exists (select 1 from public.smyl_appointment_no_charge n where n.tenant_id = v_tenant and n.appointment_id = p_appointment_id);
  v_has_link := exists (select 1 from public.smyl_appointment_quote_links l where l.tenant_id = v_tenant and l.appointment_id = p_appointment_id);
  -- Enlace cuyo servicio no se puede determinar (ninguno de sus cargos vigentes tiene servicio): se asume que cubre el servicio de la cita.
  v_link_unknown := exists (
    select 1 from public.smyl_appointment_quote_links l
     where l.tenant_id = v_tenant and l.appointment_id = p_appointment_id
       and not exists (select 1 from public.smyl_finance_charges c
                        where c.tenant_id = l.tenant_id and c.patient_id = v_appt.patient_id and c.proposal_id = l.proposal_id
                          and c.proposal_item_id = l.proposal_item_id and c.status <> 'voided' and c.service_id is not null));

  foreach v_sid in array p_service_ids loop
    select * into v_service from public.smyl_services where tenant_id = v_tenant and id = v_sid and active;
    if not found then
      raise exception using errcode = '23503', message = 'Un servicio no está disponible en el catálogo de tu clínica.';
    end if;

    v_id := null; v_status := null;
    select * into v_existing from public.smyl_finance_charges c
     where c.tenant_id = v_tenant and c.appointment_id = p_appointment_id and c.service_id = v_sid and c.status <> 'voided'
     order by c.created_at limit 1;
    if found then
      v_status := 'exists'; v_id := v_existing.id;
    elsif v_no_charge then
      v_status := 'no_charge';
    else
      v_covered := v_has_link and (
        exists (select 1 from public.smyl_appointment_quote_links l
                 join public.smyl_finance_charges c on c.tenant_id = l.tenant_id and c.proposal_id = l.proposal_id
                      and c.proposal_item_id = l.proposal_item_id and c.patient_id = v_appt.patient_id
                where l.tenant_id = v_tenant and l.appointment_id = p_appointment_id and c.status <> 'voided' and c.service_id = v_sid)
        or (v_link_unknown and v_appt.service_id is not distinct from v_sid));
      if v_covered then
        v_status := 'covered';
      else
        select p.price into v_price from public.smyl_service_branch_prices p
         where p.tenant_id = v_tenant and p.service_id = v_sid and p.branch_id = v_appt.branch_id;
        if v_price is null then v_price := v_service.reference_price; end if;
        if v_price is null or v_price <= 0 then
          v_status := 'no_price';
        else
          v_base := round(v_price, 2);
          v_tax := 0;
          if v_service.tax_treatment in ('exempt', 'non_object') then v_tax := 0;
          elsif v_service.tax_treatment = 'rate' and v_service.tax_rate is not null then v_tax := round(v_base * v_service.tax_rate, 2);
          end if;
          v_snapshot := jsonb_build_object(
            'name', v_service.name, 'patient_name', v_service.patient_name, 'category', v_service.category, 'specialty', v_service.specialty,
            'scope_type', v_service.scope_type, 'pricing_mode', v_service.pricing_mode, 'reference_price', v_service.reference_price,
            'currency', v_service.currency, 'sat_product_service_code', v_service.sat_product_service_code,
            'sat_unit_code', v_service.sat_unit_code, 'tax_object_code', v_service.tax_object_code, 'fiscal_status', v_service.fiscal_status,
            'tax_treatment', v_service.tax_treatment, 'tax_rate', v_service.tax_rate);
          -- Clave por cargo derivada de la clave de la llamada; si ya se usó en un cargo anulado, se usa una nueva.
          v_key := md5(p_idempotency_key::text || ':' || p_appointment_id::text || ':' || v_sid::text)::uuid;
          if exists (select 1 from public.smyl_finance_charges c where c.tenant_id = v_tenant and c.idempotency_key = v_key) then
            v_key := gen_random_uuid();
          end if;
          v_id := gen_random_uuid();
          perform set_config('smyl.consulta_charge', '1', true);
          insert into public.smyl_finance_charges(id, tenant_id, patient_id, branch_id, appointment_id, service_id, idempotency_key, concept,
                                                  quantity, unit_price, discount_amount, tax_amount, total_amount, created_by,
                                                  service_revision, service_snapshot, origin)
          values (v_id, v_tenant, v_appt.patient_id, v_appt.branch_id, p_appointment_id, v_sid, v_key, btrim(v_service.name),
                  1, v_base, 0, v_tax, round(v_base + v_tax, 2), auth.uid(), v_service.catalog_revision, v_snapshot, 'consulta');
          perform set_config('smyl.consulta_charge', '', true);
          insert into public.smyl_audit_events (tenant_id, actor_id, action, entity_type, entity_id, after_data)
          values (v_tenant, auth.uid(), 'insert', 'consulta_charge', v_id::text,
                  jsonb_build_object('appointment_id', p_appointment_id, 'service_id', v_sid));
          v_status := 'created';
        end if;
      end if;
    end if;

    v_item := jsonb_build_object('service_id', v_sid, 'status', v_status, 'charge_id', v_id);
    if v_see and v_id is not null then
      select v_item || jsonb_build_object('unit_price', c.unit_price, 'tax_amount', c.tax_amount, 'total_amount', c.total_amount)
        into v_item from public.smyl_finance_charges c where c.tenant_id = v_tenant and c.id = v_id;
    end if;
    v_out := v_out || jsonb_build_array(v_item);
  end loop;

  return jsonb_build_object('appointment_id', p_appointment_id, 'amounts_included', v_see, 'items', v_out,
    'manual_charges_present', exists (select 1 from public.smyl_finance_charges c
       where c.tenant_id = v_tenant and c.appointment_id = p_appointment_id and c.status <> 'voided' and c.origin is distinct from 'consulta'));
end $$;

revoke all on function public.smyl_post_consulta_charges(uuid, uuid[], uuid) from public, anon;
grant execute on function public.smyl_post_consulta_charges(uuid, uuid[], uuid) to authenticated;

commit;
