import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const mod = read('smyl-patient-branch.js');
const p360 = read('smyl-patient-360.js');
const inbox = read('smyl-inbox.js');
const admin = read('smyl-clinic-admin.js');
const css = read('smyl-clinic-admin.css');
const app = read('app.html');
const sw = read('sw.js');

function logAccessSource() {
  const a = mod.indexOf('function logAccess(');
  const b = mod.indexOf('window.SmylPatientBranch = {');
  assert.ok(a > 0 && b > a, 'logAccess existe antes de exportarse');
  return mod.slice(a, b);
}

test('logAccess: llama a la RPC, valida UUID y origen, evita repetir y nunca lanza', () => {
  const fn = logAccessSource();
  assert.match(mod, /logAccess: logAccess \}/, 'se exporta en window.SmylPatientBranch');
  assert.match(fn, /window\.sb\.rpc\('smyl_log_patient_access', \{ p_patient_id: patientId, p_via: via \}\)/);
  assert.match(fn, /via !== 'ficha' && via !== 'chat'/);
  assert.match(mod, /UUID_RE = \/\^\[0-9a-f\]\{8\}/);
  assert.match(mod, /LOG_WINDOW_MS = 30 \* 60 \* 1000/, 'anti-repetición de 30 minutos');
  assert.match(fn, /loggedAt\[key\]/);
  // Silencioso: todo dentro de try/catch y la promesa siempre capturada; sin avisos ni errores a la vista.
  assert.match(fn, /^\s*try \{/m);
  assert.match(fn, /\} catch \(_\) \{\s*return false;/);
  assert.match(fn, /request\.then\(null, function \(\) \{\}\)/, 'sin promesas sin capturar');
  assert.doesNotMatch(fn, /throw |announce\(|showError|alert\(|console\./);
});

test('logAccess en ejecución: no repite, ignora entradas inválidas y no lanza aunque falle la red', async () => {
  const fn = logAccessSource();
  const calls = [];
  let mode = 'ok';
  const window = { sb: { rpc: (name, args) => { calls.push([name, args]); if (mode === 'throw') throw new Error('x'); return mode === 'reject' ? Promise.reject(new Error('red')) : Promise.resolve({ data: true, error: null }); } } };
  const head = mod.slice(mod.indexOf('var LOG_WINDOW_MS'), mod.indexOf('function logAccess('));
  const run = new Function('window', head + fn + '; return logAccess;')(window);
  const id = '11111111-2222-4333-8444-555555555555', other = '11111111-2222-4333-8444-666666666666';
  assert.equal(run(id, 'ficha'), true);
  assert.equal(run(id, 'chat'), false, 'el mismo paciente no se repite dentro de la ventana');
  assert.equal(run('no-es-uuid', 'ficha'), false);
  assert.equal(run(other, 'otro'), false);
  assert.equal(run(null, 'ficha'), false);
  mode = 'reject';
  assert.equal(run(other, 'chat'), true, 'rechazo de la red: no lanza ni deja promesa sin capturar');
  mode = 'throw';
  const third = '11111111-2222-4333-8444-777777777777';
  assert.doesNotThrow(() => run(third, 'ficha'));
  assert.equal(calls[0][0], 'smyl_log_patient_access');
  assert.deepEqual(calls[0][1], { p_patient_id: id, p_via: 'ficha' });
  await new Promise((r) => setTimeout(r, 10));
});

test('Ficha 360 del perfil: avisa «ficha» al terminar de cargar; chat: avisa «chat» al abrir la Ficha 360', () => {
  assert.match(p360, /announcePatientContext\(s\);s\.loadState='ready';\}if\(window\.SmylPatientBranch&&window\.SmylPatientBranch\.logAccess\)window\.SmylPatientBranch\.logAccess\(s\.patient,'ficha'\);notify\(s,''\);/);
  assert.match(inbox, /window\.SmylPatientBranch && window\.SmylPatientBranch\.logAccess\) window\.SmylPatientBranch\.logAccess\(patientId, 'chat'\)/);
  const fn = inbox.slice(inbox.indexOf('function prepareFicha360Data'), inbox.indexOf('function patientBranchKey'));
  assert.ok(fn.indexOf("logAccess(patientId, 'chat')") > fn.indexOf('if (!patientId) return;'), 'solo con paciente vinculado');
  assert.doesNotMatch(inbox, /window\.tenantId|tenant_id/, 'la bandeja no toca el tenant');
});

test('Tarjeta «Accesos entre sucursales»: solo perfil global, RPC del reporte, estados y textos', () => {
  assert.match(admin, /id="clinic-admin-access"[^>]*hidden/);
  assert.match(admin, /if \(!isGlobalActor\(\)\) \{ a\.token \+= 1; a\.status = 'idle'; card\.hidden = true; return; \}/);
  assert.match(admin, /window\.sb\.rpc\('smyl_cross_branch_access_report', \{ p_days: a\.days, p_limit: ACCESS_FETCH \}\)/);
  assert.match(admin, /Registra lo que se abre desde la app\. No sustituye los permisos de cada sucursal\./);
  assert.match(admin, /Nadie ha abierto pacientes de otra sucursal en los últimos ' \+ a\.days \+ ' días\./);
  assert.match(admin, /'Revisando…'/);
  assert.match(admin, /No se pudo revisar los accesos entre sucursales\. /);
  assert.match(admin, /'Mostrar más'/);
  assert.match(admin, /ACCESS_PAGE = 50/);
  assert.match(admin, /<option value="7">[^<]*<\/option><option value="30" selected>[^<]*<\/option><option value="90">/);
  assert.match(admin, /id="clinic-admin-access-status"[^>]*aria-live="polite"/);
  assert.match(admin, /toLocaleString\('es-MX'/);
  assert.match(admin, /desde el chat' : 'desde la ficha'/);
  assert.match(admin, /syncOrphans\(\); syncAccess\(\);/);
  assert.match(css, /\.clinic-admin-access\{/);
});

test('Tarjeta de accesos: el texto del servidor se pinta con textContent / el(), nunca con innerHTML', () => {
  const a = admin.indexOf('// ── Accesos entre sucursales');
  const b = admin.indexOf('function branchActionsMenu(');
  assert.ok(a > 0 && b > a);
  const block = admin.slice(a, b);
  assert.doesNotMatch(block, /innerHTML|insertAdjacentHTML|outerHTML/);
  assert.match(block, /status\.textContent = /);
  assert.match(block, /el\('strong', '', row\.actor_name/);
  assert.match(block, /el\('strong', '', row\.patient_name/);
  assert.match(block, /el\('p', 'clinic-admin-access-where'/);
});

test('Cliente: copias de mobile/www idénticas, ?v= iguales en app.html y sw.js, sufijo de CACHE_VERSION', () => {
  for (const f of ['smyl-patient-branch.js', 'smyl-patient-360.js', 'smyl-inbox.js', 'smyl-clinic-admin.js', 'smyl-clinic-admin.css', 'app.html', 'sw.js']) {
    assert.equal(read('mobile/www/' + f), read(f), f + ' móvil igual');
  }
  for (const [file, re] of [['smyl-patient-branch.js', /smyl-patient-branch\.js\?v=(\d+)/], ['smyl-patient-360.js', /smyl-patient-360\.js\?v=(\d+)/], ['smyl-inbox.js', /smyl-inbox\.js\?v=(\d+)/],
    ['smyl-clinic-admin.js', /smyl-clinic-admin\.js\?v=(\d+)/], ['smyl-clinic-admin.css', /smyl-clinic-admin\.css\?v=(\d+)/]]) {
    assert.equal(app.match(re)[1], sw.match(re)[1], file + ': mismo ?v= en app.html y sw.js');
  }
  assert.ok(Number(app.match(/smyl-patient-branch\.js\?v=(\d+)/)[1]) >= 2, 'branch.js subió de versión');
  assert.ok(Number(app.match(/smyl-patient-360\.js\?v=(\d+)/)[1]) >= 75, '360 subió de versión');
  assert.ok(Number(app.match(/smyl-inbox\.js\?v=(\d+)/)[1]) >= 116, 'bandeja subió de versión');
  assert.ok(Number(app.match(/smyl-clinic-admin\.js\?v=(\d+)/)[1]) >= 43, 'ajustes subió de versión');
  assert.ok(Number(app.match(/smyl-clinic-admin\.css\?v=(\d+)/)[1]) >= 31, 'estilos subieron de versión');
  const cache = sw.match(/const CACHE_VERSION = '([^']+)'/)[1];
  assert.match(cache, /-accesos-sucursales-v\d+(-|$)/, 'CACHE_VERSION lleva -accesos-sucursales-vN (otras fases pueden agregar su sufijo después)');
});
