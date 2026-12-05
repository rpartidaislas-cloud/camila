// SMYL · Despliegue de la Edge Function smyl-platform desde tu computadora (sin GitHub Actions).
//
// Requisitos: Node 20+, la CLI de Supabase con sesión iniciada (`supabase login`) y un token personal de Supabase en
// SUPABASE_ACCESS_TOKEN (Supabase → Account → Access Tokens) para comprobar las migraciones antes de desplegar.
//
//   Windows (PowerShell):  $env:SUPABASE_ACCESS_TOKEN="sbp_…"; node scripts/deploy-smyl-platform.mjs
//   macOS / Linux:         SUPABASE_ACCESS_TOKEN=sbp_… node scripts/deploy-smyl-platform.mjs
//
// Pasos: 1) comprueba que todas las migraciones de la consola están aplicadas en SMYL (si falta alguna, NO despliega);
// 2) `supabase functions deploy smyl-platform --no-verify-jwt`; 3) exige que la función responda 401 «unauthorized» sin
// secreto (503 = falta SMYL_PLATFORM_ADMIN_SECRET). Nunca imprime el token.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { platformChecks, readMigrations, runGate, managementQuery } from './smyl-platform-deploy-gate.mjs';

export const PROJECT_REF = 'rpxshsiwoxdbuevjjpfw';
export const DEPLOY_ARGS = ['functions', 'deploy', 'smyl-platform', '--project-ref', PROJECT_REF, '--no-verify-jwt'];
export const FUNCTION_URL = `https://${PROJECT_REF}.supabase.co/functions/v1/smyl-platform`;

// Devuelve { ok, message }. 401 con «unauthorized» = la función nueva arrancó y tiene su secreto.
export function judgeProbe(status, body) {
  if (status === 401 && /"unauthorized"/.test(body)) return { ok: true, message: 'smyl-platform responde (401 sin secreto, como debe).' };
  if (status === 503) return { ok: false, message: 'La función responde 503: falta SMYL_PLATFORM_ADMIN_SECRET en los secretos de Edge de SMYL.' };
  return { ok: false, message: `Se esperaba 401 «unauthorized» sin secreto y llegó ${status}.` };
}

async function probe(fetchImpl = fetch) {
  let last = { ok: false, message: 'Sin respuesta.' };
  for (let i = 0; i < 6; i++) {
    try {
      const res = await fetchImpl(FUNCTION_URL, { method: 'POST', headers: { 'content-type': 'application/json', 'X-SMYL-Platform-Version': '1' }, body: '{"action":"platform.health"}' });
      last = judgeProbe(res.status, await res.text());
      if (last.ok || res.status === 503) return last;
    } catch (e) { last = { ok: false, message: `No se pudo llamar la función: ${e.message}` }; }
    await new Promise((r) => setTimeout(r, 5000));
  }
  return last;
}

async function main() {
  const token = process.env.SUPABASE_ACCESS_TOKEN || '';
  if (!token) { console.error('Falta SUPABASE_ACCESS_TOKEN (Supabase → Account → Access Tokens). No se desplegó nada.'); process.exit(1); }

  console.log('1/3 Comprobando migraciones de la consola en SMYL…');
  const checks = platformChecks(readMigrations());
  const { ok, pending } = await runGate(checks, managementQuery(PROJECT_REF, token));
  for (const c of checks) console.log(`    ${c.version}: ${pending.includes(c.version) ? 'PENDIENTE' : 'aplicada'}`);
  if (!ok) { console.error(`Faltan migraciones (${pending.join(', ')}). Aplícalas en el SQL Editor y vuelve a correr. No se desplegó nada.`); process.exit(1); }

  console.log('2/3 Desplegando smyl-platform…');
  // En Windows la CLI suele ser supabase.cmd y necesita shell; se pasa un solo comando (argumentos fijos, sin datos externos).
  const r = process.platform === 'win32'
    ? spawnSync(['supabase', ...DEPLOY_ARGS].join(' '), { stdio: 'inherit', shell: true })
    : spawnSync('supabase', DEPLOY_ARGS, { stdio: 'inherit' });
  if (r.status !== 0) { console.error('La CLI de Supabase falló; revisa el mensaje de arriba (¿`supabase login`?).'); process.exit(1); }

  console.log('3/3 Verificando…');
  const v = await probe();
  console.log(v.message);
  process.exit(v.ok ? 0 : 1);
}

const norm = (f) => { const r = resolve(f); return process.platform === 'win32' ? r.toLowerCase() : r; };
if (process.argv[1] && norm(fileURLToPath(import.meta.url)) === norm(process.argv[1])) {
  main().catch((e) => { console.error(e.message); process.exit(1); });
}
