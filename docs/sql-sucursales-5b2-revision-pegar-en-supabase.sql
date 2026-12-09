-- SMYL · Sucursales · 5B-2 (casos de simulación y fotos de propuestas) — REVISIÓN (solo lectura). Pégalo bloque por bloque
-- ANTES de aplicar 20270201100000_smyl_casos_proposal_photos_scope.sql. No modifica nada.

-- ── Bloque 1 · Políticas actuales de camila_casos (se creó fuera de las migraciones: puede tener políticas hechas a mano) ──
select policyname, permissive, cmd, qual, with_check from pg_policies where schemaname = 'public' and tablename = 'camila_casos' order by policyname;

-- ── Bloque 2 · Políticas actuales del almacenamiento de archivos (Storage) ───────────────────────────────────────────
select policyname, cmd, qual from pg_policies where schemaname = 'storage' and tablename = 'objects' order by policyname;

-- ── Bloque 3 · Qué casos verá cada quien después de aplicar la migración, por clínica ──────────────────────────────
-- con_paciente: los ve quien puede acceder a ese paciente (y el perfil global). con_creador_sin_paciente: solo quien lo creó
-- y el perfil global. COMPRUÉBALO antes de aplicar: si este número es alto (el simulador no manda user_id, pero la columna pudo
-- llenarse de otra forma), esos casos pasan a ser privados de su creador y el resto del equipo deja de verlos; avísame.
-- sin_creador_sin_paciente: casos viejos y prospectos del enlace público; SIGUEN visibles para quien tenga permiso clínico
-- (fuga residual a propósito: no tienen sucursal ni dueño; si hay muchos, decide el responsable qué hacer con ellos).
select t.nombre as clinica,
       count(*) filter (where c.paciente_id is not null) as con_paciente,
       count(*) filter (where c.paciente_id is null and c.user_id is not null) as con_creador_sin_paciente,
       count(*) filter (where c.paciente_id is null and c.user_id is null) as sin_creador_sin_paciente
from public.camila_casos c
left join public.camila_tenants t on t.id::text = c.tenant_id
group by t.nombre order by 1;

-- ── Bloque 3b · Tipos de las columnas de camila_casos (la migración exige que paciente_id y user_id sean uuid) ──────────
select column_name, data_type, column_default, is_nullable from information_schema.columns
where table_schema = 'public' and table_name = 'camila_casos' and column_name in ('paciente_id', 'user_id', 'es_prospecto');

-- ── Bloque 4 · Fotos de propuestas: cuántas hay por clínica (la lectura pasará a depender de la propuesta) ─────────────
select tenant_id, count(*) as fotos from public.smyl_file_security where bucket_id = 'smyl-proposal-photos' group by 1 order by 2 desc;
