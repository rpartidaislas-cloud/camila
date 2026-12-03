import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
const C = require('../smyl-mila-core.js');
const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');

test('MILA entiende la orden y separa al paciente', () => {
  assert.deepEqual(C.parse('Mila, ábreme diagnóstico'), { action: 'diagnosis', query: '' });
  assert.deepEqual(C.parse('abre el diagnóstico de Ana López'), { action: 'diagnosis', query: 'ana lopez' });
  assert.deepEqual(C.parse('quiero hacer una cotización para Rosa'), { action: 'quote', query: 'rosa' });
  assert.equal(C.parse('nueva cita').action, 'appointment');
  assert.equal(C.parse('ábreme la agenda').action, 'agenda');
  assert.equal(C.parse('saldo de luis ortega').action, 'billing');
  assert.equal(C.parse('ana').action, null);
  assert.deepEqual(C.parse('dictar nota de ana'), { action: 'note', query: 'ana' });
  assert.equal(C.parse('Cobros').action, 'billing');
  assert.deepEqual(C.nextFor('diagnosis').map((a) => a.id), ['plan', 'radiograph', 'periodontal', 'note']);
});

test('cita por voz: elige con opciones reales y pregunta lo que falta', () => {
  const opt = {
    services: [{ id: 's1', name: 'Limpieza dental', patient_name: 'Limpieza' }, { id: 's2', name: 'Blanqueamiento' }],
    branches: [{ id: 'b1', name: 'Centro', is_default: true }, { id: 'b2', name: 'Norte' }],
    professionals: [{ id: 'p1', display_name: 'Dra. Ruiz' }, { id: 'p2', display_name: 'Dr. Paz' }],
    professional_branches: [{ professional_id: 'p1', branch_id: 'b1' }, { professional_id: 'p2', branch_id: 'b1' }, { professional_id: 'p2', branch_id: 'b2' }],
  };
  assert.equal(C.pickAppointment(opt, {}).missing, 'service');
  assert.equal(C.pickAppointment(opt, { service_query: 'limpieza' }).missing, 'professional');
  assert.equal(C.pickAppointment(opt, { service_query: 'limpieza' }).choices.length, 2);
  const ok = C.pickAppointment(opt, { service_query: 'limpieza', professionalId: 'p1' });
  assert.equal(ok.missing, null); assert.equal(ok.branch.id, 'b1'); assert.equal(ok.professional.id, 'p1');
  assert.equal(C.pickAppointment(opt, { serviceId: 's1', branchId: 'b2' }).professional.id, 'p2');
  assert.equal(C.pickAppointment({ ...opt, branches: [{ id: 'b1', name: 'A' }, { id: 'b2', name: 'B' }] }, { serviceId: 's1' }).missing, 'branch');
});

test('diagnóstico guiado: la conclusión se reconoce y el espacio de trabajo expone lectura y atajos sin guardar', () => {
  assert.deepEqual(C.parse('dictar conclusión de Ana'), { action: 'impression', query: 'ana' });
  assert.equal(C.parse('dictar nota').action, 'note');
  const ws = read('smyl-case-workspace.js');
  assert.match(ws, /window\.SmylCaseWorkspace=\{open,openQuote,diagnosisStatus,openDiagnosisTask,dictateImpression:dictateImpressionFor,/);
  const fn = ws.slice(ws.indexOf('function diagnosisStatus'), ws.indexOf('window.SmylCaseWorkspace={'));
  assert.ok(!/\.save|\.rpc\(|\.from\(|fetch\(/.test(fn), 'solo lectura y dictado: guardar es del usuario');
  assert.equal(read('mobile/www/smyl-case-workspace.js'), ws);
});

test('MILA abre las herramientas que ya existían (entrevista, periodontograma, fotos guiadas, radiografías)', () => {
  assert.deepEqual(C.parse('entrevista a Ana'), { action: 'interview', query: 'ana' });
  assert.deepEqual(C.parse('abre el periodontograma de Luis'), { action: 'periodontal', query: 'luis' });
  assert.equal(C.parse('fotos guiadas').action, 'guided_photos');
  assert.equal(C.parse('subir radiografía de Rosa').action, 'radiograph');
  assert.equal(C.parse('ver radiografías de Rosa').action, 'files');
  const dock = read('smyl-mila-dock.js');
  assert.match(dock, /SmylMilaInterview/); assert.match(dock, /openChairside\(tool/); assert.match(dock, /openRadiographIntake/);
});

test('palabra de activación: solo «Mila» al inicio de la frase', () => {
  assert.deepEqual(C.stripWake('Mila, abre diagnóstico'), { woke: true, rest: 'abre diagnóstico' });
  assert.deepEqual(C.stripWake('oye mila abreme la agenda'), { woke: true, rest: 'abreme la agenda' });
  assert.deepEqual(C.stripWake('Mila'), { woke: true, rest: '' });
  assert.equal(C.stripWake('milagros lopez').woke, false);
  assert.equal(C.stripWake('abre el plan de Mila').woke, false);
});

test('buscar paciente: todas las palabras, sin acentos, y pregunta cuando hay homónimos', () => {
  const L = [{ nombre: 'Ana', apellido: 'López' }, { nombre: 'Ana', apellido: 'Lara' }, { nombre: 'Luis', apellido: 'Ortega' }];
  assert.equal(C.matchPatients(L, 'ana').length, 2);
  assert.equal(C.matchPatients(L, 'ana lopez').length, 1);
  assert.equal(C.matchPatients(L, 'ortega luis').length, 1);
  assert.equal(C.matchPatients(L, 'zoila').length, 0);
});

test('MILA es solo para el celular y se maneja por voz, sin chat', () => {
  const css = read('smyl-mila-dock.css'), dock = read('smyl-mila-dock.js');
  assert.match(css, /@media \(min-width:721px\)\{\.mila-dock\{display:none\}\}/);
  assert.match(dock, /function phone\(\)/);
  assert.match(dock, /root\.hidden = !show/);
  assert.match(dock, /recog\.interimResults = true/, 'muestra en vivo lo que va entendiendo');
  assert.ok(!/mila-msg-user|Alt\+M/.test(dock + css), 'sin burbujas de chat ni atajo de teclado');
  assert.ok(!/setWake|startWake/.test(dock), 'la escucha continua «Mila…» ya no existe');
});

test('el orbe está conectado, precargado en el service worker y solo navega', () => {
  for (const f of ['app.html', 'sw.js', 'mobile/www/app.html', 'mobile/www/sw.js']) {
    const s = read(f);
    for (const a of ['smyl-mila-core.js?v=7', 'smyl-mila-dock.js?v=9', 'smyl-mila-dock.css?v=5']) assert.ok(s.includes(a), f + ' ' + a);
  }
  for (const f of ['smyl-mila-core.js', 'smyl-mila-dock.js', 'smyl-mila-dock.css']) assert.equal(read('mobile/www/' + f), read(f));
  const dock = read('smyl-mila-dock.js');
  assert.ok(!/\.rpc\(|\.from\(|fetch\(/.test(dock), 'MILA no consulta ni escribe en la base');
  assert.deepEqual([...dock.matchAll(/functions\.invoke\('([a-z-]+)'/g)].map((m) => m[1]), ['mila-intent', 'mila-actions'], 'solo llama a mila-intent y mila-actions');
});
