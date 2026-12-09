import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const mod = read('smyl-patient-branch.js');
const p360 = read('smyl-patient-360.js');
const inbox = read('smyl-inbox.js');
const app = read('app.html');
const sw = read('sw.js');

test('Módulo: existe, llama a la RPC con los tres parámetros y nunca inserta HTML', () => {
  assert.match(mod, /window\.SmylPatientBranch = \{ open: open, branchName: branchName, load: load, logAccess: logAccess \}/);
  assert.match(mod, /window\.sb\.rpc\('smyl_set_patient_branch', \{ p_patient_id: patientId, p_branch_id: target, p_reason: /);
  assert.doesNotMatch(mod, /innerHTML|insertAdjacentHTML|outerHTML|document\.write/, 'sin HTML crudo');
  assert.match(mod, /textContent = /);
  assert.match(mod, /window\.sb\.from\('smyl_branches'\)\.select\('id,name,active'\)\.eq\('tenant_id', tenant\)/);
});

test('Módulo: diálogo accesible, solo sucursales activas y sin la actual', () => {
  assert.match(mod, /node\('dialog', 'smyl-v2-dialog smyl-pbranch-dialog'\)/);
  assert.match(mod, /showModal/);
  assert.match(mod, /aria-labelledby/);
  assert.match(mod, /addEventListener\('cancel'/, 'Escape cierra');
  assert.match(mod, /event\.key !== 'Tab'/, 'foco atrapado');
  assert.match(mod, /returnFocus\.focus/, 'foco restaurado');
  assert.match(mod, /row\.active && row\.id !== currentId/, 'solo activas y sin la actual');
  assert.match(mod, /isGlobal\(\)/);
  assert.match(mod, /SmylBranchScope/);
  assert.match(mod, /role', 'alert'/, 'el error se anuncia');
  assert.match(mod, /showError\(errorText\(error\)\)/, 'el error del servidor se muestra');
  assert.match(mod, /No se pudo guardar la sucursal\. Intenta de nuevo\./, 'nunca queda vacío');
});

test('Módulo: textos en español para el dentista', () => {
  for (const text of ['Solo cambia la sucursal de registro; no toca la historia clínica.', 'Motivo (opcional)', 'Cancelar', 'Asignar sucursal', 'Trasladar',
    'El paciente dejará de verse en la sucursal anterior, salvo que se comparta.']) assert.ok(mod.includes(text), text);
});

test('Ficha 360 del perfil: botón «Asignar sucursal» / «Cambiar» junto a Sucursal, solo con permiso de editar', () => {
  assert.match(p360, /function branchRow\(label,p,branch\)/);
  assert.match(p360, /can=canEditPatient\(\)&&window\.SmylPatientBranch/);
  assert.match(p360, /data-p360-branch/);
  assert.match(p360, /\(has\?'Cambiar':'Asignar sucursal'\)/);
  assert.match(p360, /is-warn/);
  assert.match(p360, /branchRow\('Sucursal',p,branch\)\+dataRow\('Profesional de cabecera'/);
  assert.match(p360, /pa\.branch_id=id;/, 'actualiza window.pacienteActual');
  assert.match(p360, /renderDatos\(s\);\s*var label=/, 'vuelve a pintar Datos');
  assert.match(p360, /n\('p','p360-notice',text\)/, 'aviso con textContent');
});

test('Ficha 360 del chat: chip y acción de sucursal del PACIENTE, con permiso, sin inventar el dato', () => {
  assert.match(inbox, /linked && hasPermission\('patients\.manage'\) && window\.SmylPatientBranch/);
  assert.match(inbox, /window\.sb\.from\('camila_pacientes'\)\.select\('id,branch_id'\)\.eq\('id', patientId\)\.maybeSingle\(\)/);
  assert.match(inbox, /'Sucursal: ' \+ \(branchLabel \|\| 'sucursal registrada'\)/);
  assert.match(inbox, /text: 'Paciente sin sucursal', tone: 'warn'/);
  assert.match(inbox, /text: 'Sucursal: sin acceso', tone: 'neutral'/);
  assert.match(inbox, /'Cambiar sucursal' : 'Asignar sucursal'/);
  assert.match(inbox, /window\.SmylPatientBranch\.open\(\{/);
  assert.match(inbox, /f360PatientBranch: \{\}/);
  assert.match(inbox, /actionChip\.onclick = action\.run/, 'la acción es un chip pulsable junto a los de sucursal');
  assert.match(inbox, /patientBranchKey\(patientId\) \{ return \(state\.actor/, 'la caché no depende de window.tenantId (el chat no toca el tenant)');
  // Falla la lectura: solo hay chip si el estado es «ready»; el error no se convierte en «sin sucursal».
  const fn = inbox.slice(inbox.indexOf('async function loadPatientBranch'), inbox.indexOf('function openPatientBranch'));
  assert.match(fn, /status: 'error'/);
  assert.match(fn, /visible: Boolean\(row && row\.id === patientId\)/);
  assert.match(fn, /branchId: row && row\.branch_id \|\| null/);
  // No se mezcla con la sucursal de la CONVERSACIÓN.
  assert.match(inbox, /action: 'set_branch'/);
  assert.doesNotMatch(fn, /set_branch/);
});

test('Ficha del perfil y chat: ningún dato del servidor entra por innerHTML en lo nuevo', () => {
  const chat = inbox.slice(inbox.indexOf('// Sucursal de REGISTRO del paciente'), inbox.indexOf('var subtitle = patient ?'));
  assert.ok(chat.length > 100);
  assert.doesNotMatch(chat, /innerHTML/);
  const fn = inbox.slice(inbox.indexOf('function patientBranchKey'), inbox.indexOf('var careHistoryCache'));
  assert.doesNotMatch(fn, /innerHTML/);
  const row = p360.slice(p360.indexOf('function branchRow'), p360.indexOf('function renderDatos'));
  assert.match(row, /esc\(name\|\|/, 'el nombre de la sucursal pasa por esc()');
  assert.doesNotMatch(row.replace(/s\.datosHost\.insertBefore/, ''), /\.innerHTML/);
});

test('Cliente: carga en app.html junto a smyl-branch-scope.js y precache en sw.js', () => {
  assert.ok(app.indexOf('smyl-branch-scope.js') < app.indexOf('smyl-patient-branch.js?v=2'), 'después de branch-scope');
  assert.match(app, /<link rel="stylesheet" href="smyl-patient-branch\.css\?v=1">/);
  assert.match(app, /<script defer src="smyl-patient-branch\.js\?v=2"><\/script>/);
  assert.ok(sw.includes("'/camila/smyl-patient-branch.js?v=2'") && sw.includes("'/camila/smyl-patient-branch.css?v=1'"));
});

test('Cliente: copias de mobile/www idénticas, ?v= iguales en app.html y sw.js, sufijo en CACHE_VERSION', () => {
  for (const f of ['smyl-patient-branch.js', 'smyl-patient-branch.css', 'smyl-patient-360.js', 'smyl-inbox.js', 'smyl-clinic-admin.js', 'smyl-clinic-admin.css', 'app.html', 'sw.js']) {
    assert.equal(read('mobile/www/' + f), read(f), f + ' móvil igual');
  }
  for (const [file, re] of [['smyl-patient-360.js', /smyl-patient-360\.js\?v=(\d+)/], ['smyl-inbox.js', /smyl-inbox\.js\?v=(\d+)/], ['smyl-clinic-admin.js', /smyl-clinic-admin\.js\?v=(\d+)/], ['smyl-clinic-admin.css', /smyl-clinic-admin\.css\?v=(\d+)/]]) {
    const a = app.match(re)[1], s = sw.match(re)[1];
    assert.equal(a, s, file + ': mismo ?v= en app.html y sw.js');
  }
  assert.ok(Number(app.match(/smyl-patient-360\.js\?v=(\d+)/)[1]) >= 75, '360 subió de versión');
  assert.ok(Number(app.match(/smyl-inbox\.js\?v=(\d+)/)[1]) >= 116, 'bandeja subió de versión');
  assert.ok(Number(app.match(/smyl-clinic-admin\.js\?v=(\d+)/)[1]) >= 43, 'ajustes subió de versión');
  const cache = sw.match(/const CACHE_VERSION = '([^']+)'/)[1];
  assert.match(cache, /-sucursal-paciente-v\d+(-|$)/, 'CACHE_VERSION lleva -sucursal-paciente-vN (otras fases pueden agregar su sufijo después)');
});

test('el formulario de edición del paciente no reescribe la sucursal de un paciente sin sucursal ni la que no cambió', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../smyl-clinic.js', import.meta.url), 'utf8');
  assert.match(src, /if \(editing && original && \(!original\.branch_id \|\| original\.branch_id === extra\.branch_id\)\) delete extra\.branch_id;/);
  assert.equal(readFileSync(new URL('../mobile/www/smyl-clinic.js', import.meta.url), 'utf8'), src, 'copia móvil igual');
});
