import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assetIndex } from './helpers/asset-version.mjs';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const admin = read('smyl-clinic-admin.js');
const css = read('smyl-clinic-admin.css');
const app = read('app.html');
const sw = read('sw.js');

test('Editar rol elige cada área con un nivel y deja los permisos delicados plegados', () => {
  const fn = admin.slice(admin.indexOf('function openRoleDialog'), admin.indexOf('function renderAll'));
  assert.match(fn, /window\.SmylRoleAccess/);
  assert.match(fn, /type="radio" name="level_/);
  assert.match(fn, /role="radiogroup"/);
  assert.match(fn, /ca-role-special/);
  assert.match(fn, /RA\.permissionsFor\(currentSelection\(\)\)/);
  assert.match(fn, /smyl_save_role_access/);
  assert.doesNotMatch(fn, /PERMISSION_GROUPS/);
});

test('el alcance de datos aparece junto a su área y solo cuando hay acceso', () => {
  const fn = admin.slice(admin.indexOf('function openRoleDialog'), admin.indexOf('function renderAll'));
  assert.match(fn, /closest\('\.ca-role-scope'\)\.hidden = !value/);
  assert.match(fn, /scopeSelect\(area\.scope, RA\.SCOPE_ORDER\)/);
  assert.match(fn, /scopeSelect\('messages', \['branches', 'clinic'\]\)/);
});

test('las plantillas y el resumen están en la ventana, y aplicar una pide confirmación si ya hay accesos', () => {
  const fn = admin.slice(admin.indexOf('function openRoleDialog'), admin.indexOf('function renderAll'));
  assert.match(fn, /data-template=/);
  assert.match(fn, /RA\.applyTemplate\(tpl, currentSelection\(\)\)/);
  assert.match(fn, /reemplaza los accesos que has elegido/);
  assert.match(fn, /ca-role-summary/);
});

test('cerrar con cambios sin guardar pide confirmación, también al pulsar fuera o Esc', () => {
  const fn = admin.slice(admin.indexOf('function openRoleDialog'), admin.indexOf('function renderAll'));
  assert.match(fn, /Tienes cambios sin guardar/);
  assert.match(fn, /dialog\.addEventListener\('cancel', onCancel\)/);
  assert.match(fn, /state\.roleClose = requestClose/);
  assert.match(admin, /if \(state\.roleClose\) state\.roleClose\(\); else event\.currentTarget\.close\(\)/);
  assert.match(fn, /dialog\.removeEventListener\('cancel', onCancel\)/);
});

test('la ventana es amplia en computadora; en celular ocupa toda la pantalla con botones fijos y objetivos táctiles de 44 px', () => {
  assert.match(css, /\.clinic-admin-dialog\.is-role\{width:min\(1080px,calc\(100vw - 48px\)\)/);
  assert.match(css, /\.clinic-admin-dialog\.is-role\{width:100%;max-width:none;height:100dvh/);
  assert.match(css, /\.ca-role-scroll\{flex:1 1 auto;min-height:0;overflow-y:auto/);
  assert.match(css, /\.ca-role-form \.clinic-admin-actions\{flex:0 0 auto/);
  assert.match(css, /\.ca-level span,\.ca-role-scope select,\.ca-template\{min-height:44px\}/);
});

test('el módulo carga antes del panel y se precarga; web y móvil son idénticos', () => {
  assert.ok(app.indexOf('smyl-role-access.js?v=2') > -1 && app.indexOf('smyl-role-access.js?v=2') < assetIndex(app, 'smyl-clinic-admin.js'));
  assert.match(sw, /\/camila\/smyl-role-access\.js\?v=2/);
  assert.match(sw, /roles-niveles-plantillas-v1/);
  for (const f of ['smyl-role-access.js', 'smyl-clinic-admin.js', 'smyl-clinic-admin.css', 'app.html', 'sw.js']) assert.equal(read(f), read(`mobile/www/${f}`), `${f} idéntico en mobile/www`);
});

test('el editor dice quién tiene el rol y la ficha explica por qué un titular no se puede reducir', () => {
  assert.match(admin, /ca-role-holders/);
  assert.match(admin, /Lo tienen /);
  // El menú de cada persona se actualiza solo (smyl-access-nav.js), ya no hay que recargar la página.
  assert.match(admin, /el menú de cada persona se actualiza solo en unos minutos/);
  assert.match(admin, /Esta persona es titular de la cuenta \(Propietario\): conserva todo el acceso/);
  assert.match(read('smyl-role-access.js'), /hint: 'Fichas y datos de contacto'/);
});
