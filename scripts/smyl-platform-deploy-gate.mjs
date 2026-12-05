// SMYL · Compuerta del despliegue de la Edge Function smyl-platform (la usa scripts/deploy-smyl-platform.mjs).
// Antes de desplegar comprueba, en la base de SMYL, que TODAS las migraciones de la consola ya están aplicadas, usando su
// sentinel de supabase/functions/_shared/migration-sentinels.mjs. Si falta alguna, no se despliega: el código nuevo podría llamar
// funciones de la base que todavía no existen. «Migración de la consola» = toda migración cuyo SQL menciona `smyl_platform_`
// (se elige por contenido, no por nombre: p. ej. 20261228100000_smyl_tenant_internal_flag define smyl_platform_set_tenant_internal).
//
// Uso suelto: SUPABASE_ACCESS_TOKEN=… PROJECT_REF=… node scripts/smyl-platform-deploy-gate.mjs
// Ejecuta solo los sentinel del repositorio (SELECT de catálogo, revisados en cada PR); no lo hace cumplir la API.
// Nunca imprime el token.
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { SENTINELAS } from '../supabase/functions/_shared/migration-sentinels.mjs';

const MIGRATION = /^(\d{14})_[a-z0-9_]+\.sql$/;

// migrations: [{ name, sql }]. Devuelve las versiones cuyo SQL menciona smyl_platform_.
export function platformVersions(migrations) {
  return migrations.filter((m) => /smyl_platform_/.test(m.sql)).map((m) => MIGRATION.exec(m.name)?.[1]).filter(Boolean).sort();
}

export function readMigrations(dir = new URL('../supabase/migrations/', import.meta.url)) {
  return readdirSync(dir).filter((f) => MIGRATION.test(f)).map((name) => ({ name, sql: readFileSync(new URL(name, dir), 'utf8') }));
}

// Devuelve [{ version, sql }] o lanza si alguna migración de la consola no tiene sentinel.
export function platformChecks(migrations, sentinelas = SENTINELAS) {
  const versions = platformVersions(migrations);
  if (!versions.length) throw new Error('No se encontraron migraciones de la consola.');
  return versions.map((version) => {
    const sql = sentinelas[version]?.sentinel;
    if (typeof sql !== 'string' || !sql.trim()) throw new Error(`La migración ${version} no tiene sentinel registrado.`);
    return { version, sql };
  });
}

// query(sql) → Promise<filas>. Devuelve { ok, pending: [versiones] }.
export async function runGate(checks, query) {
  const pending = [];
  for (const c of checks) {
    let rows;
    try { rows = await query(c.sql); } catch (e) {
      // Un token inválido o sin acceso no es «migración pendiente»: se detiene todo con un mensaje claro.
      if (e && e.auth) throw new Error('El token no es válido o no tiene acceso al proyecto SMYL (HTTP ' + e.status + '). Crea uno en Supabase → Account → Access Tokens. No se desplegó nada.');
      pending.push(c.version); continue;
    }
    if (!(Array.isArray(rows) && rows[0] && rows[0].ok === true)) pending.push(c.version);
  }
  return { ok: pending.length === 0, pending };
}

export function managementQuery(projectRef, token, fetchImpl = fetch) {
  return async (sql) => {
    const res = await fetchImpl(`https://api.supabase.com/v1/projects/${projectRef}/database/query`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ query: sql }),
    });
    if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status, auth: res.status === 401 || res.status === 403 });
    return res.json();
  };
}

async function main() {
  const token = process.env.SUPABASE_ACCESS_TOKEN || '';
  const ref = process.env.PROJECT_REF || '';
  if (!token) { console.log('::error::Falta SUPABASE_ACCESS_TOKEN.'); process.exit(1); }
  if (!/^[a-z0-9]{20}$/.test(ref)) { console.log('::error::PROJECT_REF no es válido.'); process.exit(1); }
  const checks = platformChecks(readMigrations());
  const { ok, pending } = await runGate(checks, managementQuery(ref, token));
  for (const c of checks) console.log(`${c.version}: ${pending.includes(c.version) ? 'PENDIENTE' : 'aplicada'}`);
  if (!ok) {
    console.log(`::error::Faltan migraciones de la consola en SMYL (${pending.join(', ')}). Aplícalas en el SQL Editor y vuelve a correr este despliegue.`);
    process.exit(1);
  }
}

const norm = (f) => { const r = resolve(f); return process.platform === 'win32' ? r.toLowerCase() : r; };
if (process.argv[1] && norm(fileURLToPath(import.meta.url)) === norm(process.argv[1])) {
  main().catch((e) => { console.log(`::error::${e.message}`); process.exit(1); });
}
