// Descubre, leyendo las migraciones, qué tablas tienen una columna de sucursal (branch_id, preferred_branch_id…).
// Lo usa la prueba permanente de candados por sucursal (tests/branch-locks-registry.test.mjs).
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const MIGRATIONS = new URL('../supabase/migrations/', import.meta.url);

function stripComments(sql) {
  return sql.replace(/--[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
}

// Devuelve el texto entre el paréntesis que abre en `start` y su pareja.
function balanced(sql, start) {
  let depth = 0;
  for (let i = start; i < sql.length; i += 1) {
    const ch = sql[i];
    if (ch === '(') depth += 1;
    else if (ch === ')') { depth -= 1; if (depth === 0) return sql.slice(start + 1, i); }
  }
  return '';
}

const COLUMN = /(?:^|,)\s*("?)(\w*branch_id)\1\s+(?:uuid|text|bigint|integer)\b/gi;

export function discoverBranchTables() {
  const found = new Map();
  const files = readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort();
  for (const file of files) {
    const sql = stripComments(readFileSync(new URL(file, MIGRATIONS), 'utf8'));
    for (const m of sql.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?(?:public\.)?"?(\w+)"?\s*\(/gi)) {
      const body = balanced(sql, m.index + m[0].length - 1);
      // Una columna por línea de primer nivel: se parte por comas fuera de paréntesis.
      let depth = 0, cur = '', parts = [];
      for (const ch of body) {
        if (ch === '(') depth += 1; if (ch === ')') depth -= 1;
        if (ch === ',' && depth === 0) { parts.push(cur); cur = ''; } else cur += ch;
      }
      parts.push(cur);
      for (const part of parts) {
        const col = part.trim().match(/^"?(\w*branch_id)"?\s+(?:uuid|text|bigint|integer)\b/i);
        if (col) { if (!found.has(m[1])) found.set(m[1], { columns: new Set(), file }); found.get(m[1]).columns.add(col[1]); }
      }
    }
    for (const m of sql.matchAll(/alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?(?:public\.)?"?(\w+)"?\s+([^;]*?);/gi)) {
      for (const add of m[2].matchAll(/add\s+column\s+(?:if\s+not\s+exists\s+)?"?(\w*branch_id)"?\s+(?:uuid|text|bigint|integer)\b/gi)) {
        if (!found.has(m[1])) found.set(m[1], { columns: new Set(), file });
        found.get(m[1]).columns.add(add[1]);
      }
    }
  }
  return found;
}

// Lee los arreglos de tablas que cada migración recorre con `foreach t in array array[...]` junto a un trigger de guarda.
export function guardedTablesFromMigrations() {
  const guarded = new Set(), restrictive = new Set(), patientGuarded = new Set();
  const files = readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort();
  for (const file of files) {
    const sql = stripComments(readFileSync(new URL(file, MIGRATIONS), 'utf8'));
    for (const m of sql.matchAll(/do\s+\$(\w*)\$[\s\S]*?\$\1\$/gi)) {
      const block = m[0];
      const kind = /smyl_guard_branch_write/.test(block) ? guarded : /smyl_guard_patient_write/.test(block) ? patientGuarded
        : (/as restrictive for select/.test(block) && /smyl_actor_in_branch/.test(block)) ? restrictive : null;
      if (!kind) continue;
      for (const arr of block.matchAll(/array\s*\[([^\]]*)\]/gi)) [...arr[1].matchAll(/'(\w+)'/g)].forEach((x) => kind.add(x[1]));
    }
  }
  return { guarded, restrictive, patientGuarded };
}

export function migrationFiles() {
  return readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort().map((f) => ({ file: f, sql: readFileSync(new URL(f, MIGRATIONS), 'utf8') }));
}

export { path };
