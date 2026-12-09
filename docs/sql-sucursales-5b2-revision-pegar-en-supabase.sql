-- SMYL · Sucursales · 5B-2 (casos de simulación y fotos de propuestas) — REVISIÓN (solo lectura). Pégalo bloque por bloque
-- ANTES de aplicar 20270201100000_smyl_casos_proposal_photos_scope.sql. No modifica nada.

-- ── Bloque 1 · Políticas actuales de camila_casos (se creó fuera de las migraciones: puede tener políticas hechas a mano) ──
select policyname, permissive, cmd, qual, with_check from pg_policies where schemaname = 'public' and tablename = 'camila_casos' order by policyname;

-- ── Bloque 2 · Políticas actuales del almacenamiento de archivos (Storage) ───────────────────────────────────────────
select policyname, cmd, qual from pg_policies where schemaname = 'storage' and tablename = 'objects' order by policyname;

-- ── Bloque 3 · Qué casos verá cada quien después de aplicar la migración, por clínica ──────────────────────────────
-- con_paciente: los ve quien puede acceder a ese paciente. prospecto: como hasta ahora (quien tiene permiso clínico).
-- sin_paciente_con_creador: solo quien lo creó y el perfil global. sin_paciente_sin_creador: SOLO el perfil global
-- (casos viejos sin paciente ni creador: si hay muchos, avísame antes de aplicar).
select t.nombre as clinica,
       count(*) filter (where c.paciente_id is not null) as con_paciente,
       count(*) filter (where c.paciente_id is null and coalesce(c.es_prospecto, false)) as prospecto,
       count(*) filter (where c.paciente_id is null and not coalesce(c.es_prospecto, false) and c.user_id is not null) as sin_paciente_con_creador,
       count(*) filter (where c.paciente_id is null and not coalesce(c.es_prospecto, false) and c.user_id is null) as sin_paciente_sin_creador
from public.camila_casos c
left join public.camila_tenants t on t.id::text = c.tenant_id
group by t.nombre order by 1;

-- ── Bloque 4 · Fotos de propuestas: cuántas hay por clínica (la lectura pasará a depender de la propuesta) ─────────────
select tenant_id, count(*) as fotos from public.smyl_file_security where bucket_id = 'smyl-proposal-photos' group by 1 order by 2 desc;
