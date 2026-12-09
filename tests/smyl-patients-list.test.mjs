import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const clinic = read('smyl-clinic.js');

test('la lista de pacientes se pide por páginas para no perder a nadie pasando de 1,000', () => {
  assert.match(clinic, /async function fetchAllPatients\(tenant, branchId\)/);
  assert.match(clinic, /\.range\(page \* size, page \* size \+ size - 1\)/);
  assert.match(clinic, /if \(chunk\.length < size\) return \{ rows: rows, truncated: false \}/);
  assert.match(clinic, /page < 10/);
  assert.match(clinic, /Mostramos los más recientes/);
  assert.doesNotMatch(clinic, /select\('\*'\)\.eq\('tenant_id', tenant\)\.order\('created_at', \{ ascending: false \}\)\);/);
});

test('la búsqueda ignora acentos, acepta varias palabras y teléfonos con espacios', () => {
  assert.match(clinic, /normalize\('NFD'\)\.replace\(\/\[\\u0300-\\u036f\]\/g, ''\)/);
  assert.match(clinic, /tokens\.every\(function \(t\) \{ return hay\.indexOf\(t\) !== -1; \}\)/);
  assert.match(clinic, /replace\(\/\\D\/g, ''\)\.indexOf\(digits\)/);
  assert.match(clinic, /window\.filtrarPacientes = filterPatients/);
  assert.match(clinic, /window\.filtrarDirectorioPacientes = setPatientDirectoryFilter/);
  assert.match(clinic, /patientMatchesDirectoryFilter/);
});

test('cada paciente muestra su próxima cita o última visita sin depender de la agenda', () => {
  assert.match(clinic, /\.in\('status', \['confirmed', 'arrived', 'in_progress'\]\)\.gte\('starts_at', nowIso\)/);
  assert.match(clinic, /Próxima cita: /);
  assert.match(clinic, /Última visita: /);
  assert.match(clinic, /Sin citas todavía/);
  // Si la agenda no responde (permiso o red) la lista sigue funcionando.
  assert.match(clinic, /status: 'error'/);
  assert.match(clinic, /Agenda no disponible/);
  assert.match(clinic, /patientDirectoryFilter === 'upcoming' \|\| patientDirectoryFilter === 'without-appointment'/);
});

test('los estados esperan a la agenda y sólo alertan si no existe ningún contacto', () => {
  assert.match(clinic, /function patientContactIncomplete\(p\) \{ return !\(p\.telefono \|\| p\.email\); \}/);
  assert.match(clinic, /control\.disabled = unavailable/);
  assert.match(clinic, /Estado por confirmar/);
  assert.match(clinic, /Sin teléfono ni correo/);
});

test('Agendar cita abre Nueva cita con el paciente ya elegido y sin la marca de cotización aceptada', () => {
  assert.doesNotMatch(clinic, /window\.SmylSchedule\.bookFor\(p\)/, 'la lista ya no tiene botón de agendar: toda la fila abre el expediente');
  const schedule = read('smyl-schedule.js');
  assert.match(schedule, /bookFor:function\(p\)/);
  assert.match(schedule, /cachePatients\(\[p\]\);openNew\(null,null\);/);
  // forPatient (cotización aceptada) sigue siendo el único camino con p_source accepted_proposal.
  assert.match(schedule, /p_source:patientId&&!followUp&&!proc\?'accepted_proposal':'manual'/);
  assert.match(read('app.html'), /placeholder="Nombre, teléfono o correo"/);
});

test('la lista de pacientes se distribuye igual en web, móvil y PWA', () => {
  for (const file of ['smyl-clinic.js', 'smyl-clinic.css', 'smyl-patients-directory.css', 'smyl-schedule.js', 'app.html', 'sw.js']) {
    assert.equal(read(path.join('mobile', 'www', file)), read(file), `${file} difiere en mobile/www`);
  }
  assert.match(read('app.html'), /smyl-clinic\.js\?v=\d+/);
  assert.match(read('sw.js'), /smyl-clinic\.js\?v=\d+/);
});

test('los demás módulos tampoco se quedan en 1,000 pacientes', () => {
  const home = read('smyl-daily-home.js');
  // Inicio ya no descarga a todos los pacientes: pide solo los nombres de las citas y solicitudes de hoy, por lotes de 100.
  assert.doesNotMatch(home, /from\('camila_pacientes'\)\.select\('id,nombre,apellido'\)\.eq\('tenant_id',state\.tenant\)\.order\('nombre'\)/);
  assert.match(home, /async function namesFor\(tenant,ids\)/);
  assert.match(home, /\.in\('id',unique\.slice\(i,i\+100\)\)/);
  // Los selectores que sí necesitan la lista completa la piden por páginas.
  // Inventario tampoco descarga a todos: pide solo los nombres de citas y movimientos (lotes de 100) y busca pacientes en el servidor.
  const inventory = read('smyl-inventory.js');
  assert.doesNotMatch(inventory, /async function patientPages/);
  assert.match(inventory, /async function ensurePatients\(\)/);
  assert.match(inventory, /\.in\('id',ids\.slice\(i,i\+100\)\)/);
  assert.match(inventory, /smyl_search_patients/);
  for (const file of ['smyl-clinic.js', 'smyl-case-client.js']) {
    const source = read(file);
    assert.match(source, /\.range\(page ?\* ?1000,\s*page ?\* ?1000 ?\+ ?999\)/, `${file} debe paginar`);
    assert.match(source, /page ?< ?10/, `${file} debe limitar las páginas`);
  }
  assert.doesNotMatch(read('smyl-case-client.js'), /\.limit\(1000\)/);
});
