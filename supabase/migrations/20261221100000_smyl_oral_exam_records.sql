-- Exploración bucal · registros complementarios fechados (Fase 2):
--   * plaque         Índice de placa (O'Leary): dientes examinados y caras con placa; el porcentaje lo calcula el servidor.
--   * occlusion_tmj  Oclusión y ATM: clase molar/canina, sobremordida, resalte, línea media, mordida cruzada/abierta y ATM.
-- Solo se agregan. Una corrección es un registro nuevo que apunta al anterior (supersedes) con su motivo; nada se edita ni se borra.
-- Leer: clinical.read + acceso clínico al paciente. Escribir: solo por smyl_add_oral_exam_record (clinical.write + acceso).
-- No toca el documento dental ni los antecedentes. Aditiva e idempotente.
begin;

create table if not exists public.smyl_oral_exam_records (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.camila_tenants(id) on delete cascade,
  patient_id uuid not null,
  kind text not null check (kind in ('plaque', 'occlusion_tmj')),
  exam_date date not null check (exam_date >= date '1900-01-01'),
  data jsonb not null check (jsonb_typeof(data) = 'object' and pg_column_size(data) <= 8000),
  score numeric(5,2) check (score is null or score between 0 and 100),
  notes text not null default '' check (char_length(notes) <= 500),
  supersedes uuid,
  correction_reason text not null default '',
  recorded_by uuid not null default auth.uid(),
  created_at timestamptz not null default now(),
  foreign key (tenant_id, patient_id) references public.camila_pacientes (tenant_id, id),
  unique (tenant_id, patient_id, kind, id),
  foreign key (tenant_id, patient_id, kind, supersedes) references public.smyl_oral_exam_records (tenant_id, patient_id, kind, id),
  check ((kind = 'plaque') = (score is not null)),
  check ((supersedes is null and correction_reason = '') or (supersedes is not null and char_length(btrim(correction_reason)) between 3 and 300))
);
create index if not exists smyl_oral_exam_records_patient_idx on public.smyl_oral_exam_records (tenant_id, patient_id, kind, exam_date desc);
-- Un registro solo puede corregirse una vez.
create unique index if not exists smyl_oral_exam_records_one_correction on public.smyl_oral_exam_records (supersedes) where supersedes is not null;

alter table public.smyl_oral_exam_records enable row level security;
revoke all on public.smyl_oral_exam_records from public, anon, authenticated;
grant select on public.smyl_oral_exam_records to authenticated;
drop policy if exists smyl_oral_exam_records_read on public.smyl_oral_exam_records;
create policy smyl_oral_exam_records_read on public.smyl_oral_exam_records for select to authenticated
  using (public.smyl_has_permission(tenant_id, 'clinical.read') and public.smyl_can_access_patient(tenant_id, patient_id, 'clinical'));

-- Nada se edita ni se borra (se corrige con un registro nuevo). Solo el borrado en cascada o la depuración por retención.
create or replace function public.smyl_oral_exam_records_immutable()
returns trigger language plpgsql set search_path = pg_catalog, public as $$
begin
  if tg_op = 'DELETE' and (pg_trigger_depth() > 1 or coalesce(current_setting('smyl.retention_purge', true), '') = 'nom004-5y') then return old; end if;
  raise exception using errcode = '55000', message = 'Los registros de exploración no se modifican; agrega una corrección con su motivo.';
end;
$$;
drop trigger if exists smyl_oral_exam_records_immutable on public.smyl_oral_exam_records;
create trigger smyl_oral_exam_records_immutable before update or delete on public.smyl_oral_exam_records
  for each row execute function public.smyl_oral_exam_records_immutable();

create or replace function public.smyl_add_oral_exam_record(
  p_patient_id uuid, p_kind text, p_exam_date date, p_data jsonb, p_notes text,
  p_supersedes uuid default null, p_correction_reason text default null)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_tenant uuid := public.smyl_current_tenant();
  v_id uuid;
  v_notes text := btrim(coalesce(p_notes, ''));
  v_reason text := '';
  v_norm jsonb := '{}'::jsonb;
  v_score numeric(5,2) := null;
  v_key text;
  v_item jsonb;
  v_val jsonb;
  v_num numeric;
  v_range jsonb;
  v_tooth text;
  v_faces jsonb;
  v_face text;
  v_exam text[] := '{}';
  v_seen text[];
  v_marked integer := 0;
  v_plaque jsonb := '{}'::jsonb;
  v_arr jsonb;
  v_prev public.smyl_oral_exam_records%rowtype;
  -- Catálogos de la oclusión y el ATM.
  c_enums constant jsonb := '{
    "molar_right": ["I","II","III","no_evaluable"], "molar_left": ["I","II","III","no_evaluable"],
    "canine_right": ["I","II","III","no_evaluable"], "canine_left": ["I","II","III","no_evaluable"],
    "midline": ["centrada","desviada_derecha","desviada_izquierda"],
    "tmj_sounds_right": ["ninguno","chasquido","crepitacion"], "tmj_sounds_left": ["ninguno","chasquido","crepitacion"],
    "opening_deviation": ["ninguna","derecha","izquierda"]}';
  c_ranges constant jsonb := '{"overbite_mm": [-10,15], "overjet_mm": [-10,15], "midline_mm": [0,10], "max_opening_mm": [0,80]}';
begin
  if v_tenant is null or not public.smyl_has_permission(v_tenant, 'clinical.write')
     or not exists (select 1 from public.camila_pacientes where tenant_id = v_tenant and id = p_patient_id)
     or not public.smyl_can_access_patient(v_tenant, p_patient_id, 'clinical') then
    raise exception using errcode = '42501', message = 'No tienes permiso para registrar la exploración de este paciente.';
  end if;
  if p_kind is null or p_kind not in ('plaque', 'occlusion_tmj') then
    raise exception using errcode = '22023', message = 'Tipo de registro no válido.';
  end if;
  if p_exam_date is null or p_exam_date < date '1900-01-01' or p_exam_date > current_date + 1 then
    raise exception using errcode = '22023', message = 'La fecha del examen no es válida (no puede ser posterior a mañana).';
  end if;
  if char_length(v_notes) > 500 then
    raise exception using errcode = '22023', message = 'Las notas admiten hasta 500 caracteres.';
  end if;
  if p_data is null or jsonb_typeof(p_data) <> 'object' then
    raise exception using errcode = '22023', message = 'Datos del registro no válidos.';
  end if;

  if p_supersedes is not null then
    v_reason := btrim(coalesce(p_correction_reason, ''));
    if char_length(v_reason) < 3 or char_length(v_reason) > 300 then
      raise exception using errcode = '22023', message = 'Escribe el motivo de la corrección (entre 3 y 300 caracteres).';
    end if;
    select * into v_prev from public.smyl_oral_exam_records
     where tenant_id = v_tenant and patient_id = p_patient_id and id = p_supersedes for update;
    if not found or v_prev.kind <> p_kind then
      raise exception using errcode = '22023', message = 'El registro que quieres corregir no existe para este paciente y tipo.';
    end if;
    if exists (select 1 from public.smyl_oral_exam_records where supersedes = p_supersedes) then
      raise exception using errcode = '22023', message = 'Ese registro ya fue corregido; corrige el más reciente.';
    end if;
  end if;

  if p_kind = 'plaque' then
    if jsonb_typeof(p_data->'examined') is distinct from 'array' then
      raise exception using errcode = '22023', message = 'Indica los dientes examinados.';
    end if;
    for v_item in select value from jsonb_array_elements(p_data->'examined') loop
      if jsonb_typeof(v_item) <> 'string' or (v_item #>> '{}') !~ '^[1-4][1-8]$' then
        raise exception using errcode = '22023', message = 'Solo se admiten dientes permanentes (11 a 48).';
      end if;
      if (v_item #>> '{}') = any(v_exam) then
        raise exception using errcode = '22023', message = 'Hay dientes repetidos en la lista de examinados.';
      end if;
      v_exam := v_exam || (v_item #>> '{}');
    end loop;
    if coalesce(array_length(v_exam, 1), 0) not between 1 and 32 then
      raise exception using errcode = '22023', message = 'Examina al menos un diente (máximo 32).';
    end if;
    if p_data ? 'plaque' and jsonb_typeof(p_data->'plaque') not in ('object', 'null') then
      raise exception using errcode = '22023', message = 'El registro de placa no es válido.';
    end if;
    if jsonb_typeof(p_data->'plaque') = 'object' then
      for v_tooth, v_faces in select key, value from jsonb_each(p_data->'plaque') loop
        if not (v_tooth = any(v_exam)) then
          raise exception using errcode = '22023', message = 'El diente ' || left(v_tooth, 4) || ' tiene placa pero no está examinado.';
        end if;
        if jsonb_typeof(v_faces) <> 'array' then
          raise exception using errcode = '22023', message = 'Las caras con placa no son válidas.';
        end if;
        v_seen := '{}';
        for v_item in select value from jsonb_array_elements(v_faces) loop
          if jsonb_typeof(v_item) <> 'string' or (v_item #>> '{}') not in ('M', 'D', 'V', 'L') then
            raise exception using errcode = '22023', message = 'Las caras admitidas son M, D, V y L.';
          end if;
          if (v_item #>> '{}') = any(v_seen) then
            raise exception using errcode = '22023', message = 'Hay caras repetidas en el diente ' || v_tooth || '.';
          end if;
          v_seen := v_seen || (v_item #>> '{}');
        end loop;
        if array_length(v_seen, 1) > 0 then
          v_marked := v_marked + array_length(v_seen, 1);
          -- Orden canónico de las caras.
          v_plaque := v_plaque || jsonb_build_object(v_tooth, (select coalesce(jsonb_agg(f), '[]'::jsonb) from unnest(array['M','D','V','L']) f where f = any(v_seen)));
        end if;
      end loop;
    end if;
    v_norm := jsonb_build_object('examined', (select to_jsonb(array_agg(t order by t)) from unnest(v_exam) t), 'plaque', v_plaque);
    v_score := round(100.0 * v_marked / (array_length(v_exam, 1) * 4), 2);
  else
    -- Solo claves conocidas; lo desconocido se descarta.
    for v_key in select jsonb_object_keys(c_enums) loop
      v_val := p_data->v_key;
      if v_val is null or jsonb_typeof(v_val) = 'null' then continue; end if;
      if jsonb_typeof(v_val) <> 'string' or not (c_enums->v_key @> v_val) then
        raise exception using errcode = '22023', message = 'Valor no válido en «' || v_key || '».';
      end if;
      v_norm := v_norm || jsonb_build_object(v_key, v_val);
    end loop;
    for v_key in select jsonb_object_keys(c_ranges) loop
      v_val := p_data->v_key;
      if v_val is null or jsonb_typeof(v_val) = 'null' then continue; end if;
      v_range := c_ranges->v_key;
      if jsonb_typeof(v_val) <> 'number' or (v_val #>> '{}')::numeric not between (v_range->>0)::numeric and (v_range->>1)::numeric then
        raise exception using errcode = '22023', message = 'Valor fuera de rango en «' || v_key || '» (' || (v_range->>0) || ' a ' || (v_range->>1) || ').';
      end if;
      v_num := round((v_val #>> '{}')::numeric, 1);
      v_norm := v_norm || jsonb_build_object(v_key, v_num);
    end loop;
    foreach v_key in array array['open_bite', 'tmj_pain_right', 'tmj_pain_left'] loop
      v_val := p_data->v_key;
      if v_val is null or jsonb_typeof(v_val) = 'null' then continue; end if;
      if jsonb_typeof(v_val) <> 'boolean' then
        raise exception using errcode = '22023', message = 'Valor no válido en «' || v_key || '».';
      end if;
      v_norm := v_norm || jsonb_build_object(v_key, v_val);
    end loop;
    v_arr := p_data->'crossbite';
    if v_arr is not null and jsonb_typeof(v_arr) <> 'null' then
      if jsonb_typeof(v_arr) <> 'array' then
        raise exception using errcode = '22023', message = 'La mordida cruzada no es válida.';
      end if;
      v_seen := '{}';
      for v_item in select value from jsonb_array_elements(v_arr) loop
        if jsonb_typeof(v_item) <> 'string' or (v_item #>> '{}') not in ('anterior', 'posterior_derecha', 'posterior_izquierda') then
          raise exception using errcode = '22023', message = 'La mordida cruzada no es válida.';
        end if;
        if not ((v_item #>> '{}') = any(v_seen)) then v_seen := v_seen || (v_item #>> '{}'); end if;
      end loop;
      if coalesce(array_length(v_seen, 1), 0) > 0 then
        v_norm := v_norm || jsonb_build_object('crossbite', (select jsonb_agg(f) from unnest(array['anterior','posterior_derecha','posterior_izquierda']) f where f = any(v_seen)));
      end if;
    end if;
    if v_norm ? 'midline_mm' and coalesce(v_norm->>'midline', '') not in ('desviada_derecha', 'desviada_izquierda') then
      raise exception using errcode = '22023', message = 'La desviación en mm solo aplica si la línea media está desviada.';
    end if;
    if v_norm = '{}'::jsonb then
      raise exception using errcode = '22023', message = 'Registra al menos un dato de oclusión o ATM.';
    end if;
  end if;

  begin
    insert into public.smyl_oral_exam_records (tenant_id, patient_id, kind, exam_date, data, score, notes, supersedes, correction_reason, recorded_by)
    values (v_tenant, p_patient_id, p_kind, p_exam_date, v_norm, v_score, v_notes, p_supersedes, v_reason, auth.uid())
    returning id into v_id;
  exception when unique_violation then
    raise exception using errcode = '22023', message = 'Ese registro ya fue corregido; corrige el más reciente.';
  end;
  return v_id;
end;
$$;
revoke all on function public.smyl_add_oral_exam_record(uuid, text, date, jsonb, text, uuid, text) from public, anon;
grant execute on function public.smyl_add_oral_exam_record(uuid, text, date, jsonb, text, uuid, text) to authenticated;

commit;
