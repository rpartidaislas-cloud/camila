import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const admin = read('smyl-clinic-admin.js');

test('Pacientes sin sucursal: llama a las tres RPC del servidor', () => {
  assert.match(admin, /window\.sb\.rpc\('smyl_patient_branch_backfill_preview'\)/);
  assert.match(admin, /window\.sb\.rpc\('smyl_patient_branch_backfill_apply', \{ p_patient_ids: null \}\)/, 'las sugeridas se asignan sin lista (solo firmes)');
  assert.match(admin, /window\.sb\.rpc\('smyl_patient_branch_backfill_apply', \{ p_patient_ids: \[row\.patient_id\] \}\)/);
  assert.match(admin, /window\.sb\.rpc\('smyl_transfer_patient_branch', \{ p_patient_id: row\.patient_id, p_to_branch: branchId/);
});

test('Pacientes sin sucursal: la tarjeta solo se muestra al perfil global (orden en pantalla; el servidor lo exige igual)', () => {
  assert.match(admin, /scope && typeof scope\.isGlobal === 'function' && scope\.isGlobal\(\)/);
  assert.match(admin, /if \(!isGlobalActor\(\)\) \{ o\.token \+= 1; card\.hidden = true; return; \}/);
  assert.match(admin, /id="clinic-admin-orphans"[^>]*\bhidden\b/, 'nace oculta');
  assert.match(admin, /renderOperations\(\); renderTeam\(\); setTab\(state\.tab\); syncOrphans\(\);/);
});

test('Pacientes sin sucursal: estados, confirmación y textos claros', () => {
  assert.match(admin, /Revisando pacientes sin sucursal…/);
  assert.match(admin, /'Reintentar'/);
  assert.match(admin, /No se pudo revisar la lista de pacientes sin sucursal\./);
  assert.match(admin, /Todos los pacientes tienen sucursal ✓/);
  assert.match(admin, /con propuesta firme, ' \+ counts\.review \+ ' por revisar, ' \+ counts\.none \+ ' sin evidencia/);
  assert.match(admin, /'Asignar las ' \+ counts\.firm \+ ' sugeridas'/);
  assert.match(admin, /Solo cambia la sucursal de registro; no toca historia clínica\. Quedará un registro de quién lo hizo\./);
  assert.match(admin, /askConfirm\('Se asignará la sucursal propuesta/);
  assert.match(admin, /var ORPHAN_PAGE = 100;/);
  assert.match(admin, /'Mostrar más \('/);
  for (const reason of ['Única sucursal de la clínica', 'Todas sus citas son en ', 'Última cita en ', 'Sin evidencia: elige la sucursal']) assert.ok(admin.includes(reason), reason);
  assert.match(admin, /id="clinic-admin-orphans-summary"[^>]*aria-live="polite"/, 'el resumen se anuncia');
});

test('Pacientes sin sucursal: el texto del servidor se pinta con textContent, no con innerHTML', () => {
  const a = admin.indexOf('// ── Pacientes sin sucursal');
  const b = admin.indexOf('function branchActionsMenu(');
  assert.ok(a > 0 && b > a);
  const block = admin.slice(a, b);
  assert.doesNotMatch(block, /innerHTML|insertAdjacentHTML/);
  assert.match(block, /summary\.textContent = /);
  assert.match(block, /el\('strong', '', row\.patient_name/);
  assert.match(admin, /function esc\(value\)/);
});

test('Cliente: copias de mobile/www idénticas y versiones alineadas', () => {
  for (const f of ['smyl-clinic-admin.js', 'smyl-clinic-admin.css', 'app.html', 'sw.js']) assert.equal(read('mobile/www/' + f), read(f), f + ' móvil igual');
  const app = read('app.html'), sw = read('sw.js');
  const js = app.match(/smyl-clinic-admin\.js\?v=(\d+)/)[1], css = app.match(/smyl-clinic-admin\.css\?v=(\d+)/)[1];
  assert.ok(sw.includes(`/camila/smyl-clinic-admin.js?v=${js}'`), 'sw.js usa el mismo ?v= del JS');
  assert.ok(sw.includes(`/camila/smyl-clinic-admin.css?v=${css}'`), 'sw.js usa el mismo ?v= del CSS');
  const cache = sw.match(/const CACHE_VERSION = '([^']+)'/)[1];
  assert.ok(cache.includes('-pacientes-sin-sucursal-v1'), 'CACHE_VERSION lleva el sufijo nuevo (otras fases pueden agregar el suyo después)');
});

test('Cliente: estilos mínimos reutilizan clinic-admin-* y se ven a 390 px', () => {
  const css = read('smyl-clinic-admin.css');
  assert.match(css, /\.clinic-admin-orphan\{/);
  assert.match(css, /@media\(max-width:760px\)\{\.clinic-admin-orphan\{grid-template-columns:minmax\(0,1fr\)\}/);
  assert.match(css, /\.clinic-admin-orphans h2:focus-visible/);
});
