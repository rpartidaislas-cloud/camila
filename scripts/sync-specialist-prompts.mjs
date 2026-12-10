// Genera supabase/functions/_shared/radiograph-specialist-prompts.ts desde docs/evidencia/prompts/*-v1.md (fuente única).
// Uso: node scripts/sync-specialist-prompts.mjs [--check]
import fs from 'node:fs';
// cefalometria NO se carga: queda como marcador hasta que el asesor decida su contrato de salida (ver docs/regulatorio/REGISTRO.md).
const MODS = { panoramica: 'panoramica', periapical: 'periapical', aleta_mordida: 'aleta-mordida' };
export const MARCADORES = { cefalometria: 'PENDIENTE_PROMPT_cefalometria (se carga desde docs/evidencia/prompts/cefalometria-v1.md)' };
export function leerPrompts() {
  const out = {};
  for (const [m, f] of Object.entries(MODS)) {
    const md = fs.readFileSync(new URL(`../docs/evidencia/prompts/${f}-v1.md`, import.meta.url), 'utf8');
    const hits = [...md.matchAll(/```text\n([\s\S]*?)```/g)];
    if (hits.length !== 1) throw new Error(`${f}: se esperaba un solo bloque text, hay ${hits.length}`);
    out[m] = hits[0][1].trim();
  }
  return out;
}
const dest = new URL('../supabase/functions/_shared/radiograph-specialist-prompts.ts', import.meta.url);
const cur = fs.readFileSync(dest, 'utf8');
const head = cur.slice(0, cur.indexOf('export const SPECIALIST_PROMPTS'));
const tail = cur.slice(cur.indexOf('// Un texto vacío'));
const p = { ...leerPrompts(), ...MARCADORES };
const body = 'export const SPECIALIST_PROMPTS: Record<Modality, string> = {\n' + Object.entries(p).map(([m, t]) => `  ${m}: ${JSON.stringify(t)},`).join('\n') + '\n};\n\n';
const next = head + body + tail;
if (process.argv.includes('--check')) { if (next !== cur) { console.error('prompts.ts desincronizado con docs/evidencia/prompts'); process.exit(1); } }
else fs.writeFileSync(dest, next);
