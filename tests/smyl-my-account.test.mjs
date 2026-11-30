import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const require = createRequire(import.meta.url);
const A = require('../smyl-my-account.js');
const RA = require('../smyl-role-access.js');

test('accesos rápidos: sólo lo que el rol puede abrir', () => {
  const routes = ['directorio', 'muse', 'agenda', 'plan', 'almacenamiento', 'seguridad', 'cumplimiento', 'configuracion'];
  const owner = A.visibleShortcuts({ owner: true, professional: false, permissions: {}, routes }).map(s => s.key);
  assert.deepEqual(owner, ['directorio', 'muse', 'agenda', 'plan', 'almacenamiento', 'seguridad', 'cumplimiento', 'configuracion']);
  const reception = A.visibleShortcuts({ owner: false, professional: false, permissions: { 'schedule.read': true }, routes }).map(s => s.key);
  assert.deepEqual(reception, ['agenda'], 'recepción no ve plan, seguridad ni configuración');
  const dentist = A.visibleShortcuts({ owner: false, professional: true, permissions: { 'schedule.read': true }, routes }).map(s => s.key);
  assert.deepEqual(dentist, ['directorio', 'muse', 'agenda']);
  assert.deepEqual(A.visibleShortcuts({ owner: false, professional: false, permissions: {}, routes }), []);
  assert.deepEqual(A.visibleShortcuts({ owner: true, professional: true, permissions: {}, routes: ['agenda'] }).map(s => s.key), ['agenda'], 'omite pantallas que no existen');
});

test('qué puedo hacer: traduce permisos a áreas y niveles con el lenguaje de Roles y permisos', () => {
  const r = A.accessRows(['patients.read', 'patients.manage', 'schedule.read', 'finance.read'], false, RA);
  assert.deepEqual(r.rows.map(x => [x.area, x.level]), [['Pacientes', 'Ver y editar'], ['Agenda', 'Ver'], ['Cobros y caja', 'Ver']]);
  assert.ok(r.none.length >= 3);
  assert.equal(A.accessRows([], true, RA).full, true);
  assert.equal(A.accessRows([], false, null).unavailable, true);
});

test('último acceso en lenguaje claro', () => {
  const now = new Date('2026-11-30T20:00:00').getTime();
  assert.match(A.formatLastSignIn('2026-11-30T09:12:00', now), /^Hoy a las /);
  assert.match(A.formatLastSignIn('2026-11-29T21:00:00', now), /^Ayer a las /);
  assert.match(A.formatLastSignIn('2026-11-10T09:12:00', now), /noviembre de 2026/);
  assert.equal(A.formatLastSignIn('', now), '');
});

test('sólo lectura, sin almacenamiento local, conserva el formulario y está publicado en web, móvil y PWA', () => {
  const src = read('smyl-my-account.js');
  assert.doesNotMatch(src, /localStorage|sessionStorage|indexedDB/);
  assert.doesNotMatch(src, /\.(insert|update|upsert|delete)\(/);
  assert.doesNotMatch(src, /innerHTML/, 'todo texto con textContent');
  assert.match(src, /legacy\.firstChild/, 'mueve (no recrea) las tarjetas existentes: conserva mc-* y guardarPerfil');
  for (const file of ['app.html', 'mobile/www/app.html']) { const html = read(file); assert.match(html, /smyl-my-account\.css\?v=1/); assert.match(html, /smyl-my-account\.js\?v=1/); }
  for (const file of ['sw.js', 'mobile/www/sw.js']) { const sw = read(file); assert.match(sw, /smyl-my-account\.css\?v=1/); assert.match(sw, /smyl-my-account\.js\?v=1/); }
  assert.match(read('mobile/scripts/sync-web.js'), /smyl-my-account\.js/);
  assert.equal(read('smyl-my-account.js'), read('mobile/www/smyl-my-account.js'));
  const css = read('smyl-my-account.css');
  assert.match(css, /min-height:44px/);
  assert.doesNotMatch(css, /font-size:(?:[0-9]|1[01])(?:\.\d+)?px/, 'texto mínimo de 12 px');
});
