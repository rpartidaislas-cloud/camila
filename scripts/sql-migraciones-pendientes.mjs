// Genera UNA consulta para pegar en el SQL Editor de SMYL que dice qué migraciones del repositorio faltan.
// Solo lee: cruza el historial de Supabase (supabase_migrations.schema_migrations) con las sentinelas de
// supabase/functions/_shared/migration-sentinels.mjs. Lo único que crea es una función temporal (pg_temp) que
// desaparece al cerrar la sesión y sirve para que una sentinela con error no detenga a las demás.
//
//   node scripts/sql-migraciones-pendientes.mjs                 → imprime la consulta
//   node scripts/sql-migraciones-pendientes.mjs | Set-Clipboard → (PowerShell) la copia al portapapeles
//   node scripts/sql-migraciones-pendientes.mjs --todas         → también lista las ya aplicadas
//
// Resultado (una fila por migración que no consta como aplicada):
//   falta            la sentinela dice que sus objetos no existen: hay que aplicarla.
//   error            la sentinela no pudo correr (el detalle viene en la columna); revisar a mano.
//   sin comprobar    no está en el historial y no tiene sentinela: revisar a mano si sus objetos existen.
//   reaplicable      no está en el historial; solo redefine funciones, se puede volver a correr sin riesgo.
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { SENTINELAS } from '../supabase/functions/_shared/migration-sentinels.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const todas = process.argv.includes('--todas');
const archivos = readdirSync(path.join(root, 'supabase', 'migrations')).filter((f) => /^\d{14}_.*\.sql$/.test(f)).sort();

// Cada texto va con dollar-quoting propio para no escapar comillas de las sentinelas.
const literal = (texto) => {
  let tag = 'q';
  while (texto.includes('$' + tag + '$')) tag += 'q';
  return '$' + tag + '$' + texto + '$' + tag + '$';
};

const filas = archivos.map((archivo) => {
  const version = archivo.slice(0, 14);
  const regla = SENTINELAS[version] || {};
  const sentinela = regla.sentinel ? literal(regla.sentinel) : 'null';
  return `  ('${version}', ${literal(archivo)}, ${sentinela}::text, ${regla.reapply ? 'true' : 'false'})`;
});

process.stdout.write(`-- Migraciones del repositorio que faltan en esta base (generado por scripts/sql-migraciones-pendientes.mjs).
-- Solo lee. ${archivos.length} migraciones en el repositorio.
create or replace function pg_temp.smyl_sentinela(q text) returns text language plpgsql as $f$
declare ok boolean;
begin
  execute q into ok;
  return case when ok then 'aplicada' else 'falta' end;
exception when others then
  return 'error: ' || sqlerrm;
end $f$;

with repo(version, archivo, sentinela, reaplicable) as (values
${filas.join(',\n')}
),
historial as (
  select version::text as version from supabase_migrations.schema_migrations
),
estado as (
  select r.version, r.archivo,
    case
      when h.version is not null then 'aplicada (historial)'
      when r.sentinela is not null then pg_temp.smyl_sentinela(r.sentinela)
      when r.reaplicable then 'reaplicable'
      else 'sin comprobar'
    end as estado
  from repo r left join historial h on h.version = r.version
)
select version, archivo, estado
from estado
${todas ? '' : "where estado not in ('aplicada', 'aplicada (historial)')\n"}order by case when estado = 'falta' then 0 when estado like 'error%' then 1 when estado = 'reaplicable' then 2 when estado = 'sin comprobar' then 3 else 4 end, version;
`);
