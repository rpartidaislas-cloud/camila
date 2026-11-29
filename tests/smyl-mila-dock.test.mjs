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
  assert.deepEqual(C.nextFor('diagnosis').map((a) => a.id), ['plan', 'files', 'note']);
});

test('buscar paciente: todas las palabras, sin acentos, y pregunta cuando hay homónimos', () => {
  const L = [{ nombre: 'Ana', apellido: 'López' }, { nombre: 'Ana', apellido: 'Lara' }, { nombre: 'Luis', apellido: 'Ortega' }];
  assert.equal(C.matchPatients(L, 'ana').length, 2);
  assert.equal(C.matchPatients(L, 'ana lopez').length, 1);
  assert.equal(C.matchPatients(L, 'ortega luis').length, 1);
  assert.equal(C.matchPatients(L, 'zoila').length, 0);
});

test('el orbe está conectado, precargado en el service worker y solo navega', () => {
  for (const f of ['app.html', 'sw.js', 'mobile/www/app.html', 'mobile/www/sw.js']) {
    const s = read(f);
    for (const a of ['smyl-mila-core.js?v=3', 'smyl-mila-dock.js?v=3', 'smyl-mila-dock.css?v=2']) assert.ok(s.includes(a), f + ' ' + a);
  }
  for (const f of ['smyl-mila-core.js', 'smyl-mila-dock.js', 'smyl-mila-dock.css']) assert.equal(read('mobile/www/' + f), read(f));
  const dock = read('smyl-mila-dock.js');
  assert.ok(!/\.rpc\(|\.from\(|fetch\(/.test(dock), 'MILA no consulta ni escribe en la base');
  assert.deepEqual([...dock.matchAll(/functions\.invoke\('([a-z-]+)'/g)].map((m) => m[1]), ['mila-intent'], 'solo llama a mila-intent');
});
