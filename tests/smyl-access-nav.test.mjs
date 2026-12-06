import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { assertAssetVersionAtLeast } from './helpers/asset-version.mjs';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const require = createRequire(import.meta.url);
const N = require('../smyl-access-nav.js');
const RA = require('../smyl-role-access.js');
const ctxOf = keys => ({ owner: false, perms: Object.fromEntries(keys.map(k => [k, true])) });

test('el propietario conserva todo aunque tenga un rol; sin datos no se oculta nada', () => {
  for (const route of Object.keys(N.RULES)) {
    assert.equal(N.allowed(route, { owner: true, perms: {} }), true, route);
    assert.equal(N.allowed(route, { owner: false, unknown: true, perms: {} }), true, 'falla abierto: ' + route);
    assert.equal(N.allowed(route, null), true);
  }
  assert.equal(N.allowed('dashboard', ctxOf([])), true, 'Inicio siempre');
  assert.equal(N.allowed('mi-cuenta', ctxOf([])), true, 'Mi cuenta siempre');
});

test('rol de Finanzas: ve cobros y cotizaciones; no ve agenda ni pacientes', () => {
  const finance = ctxOf(['proposal.read', 'finance.read', 'finance.manage', 'finance.cash', 'finance.refund', 'clinic.read', 'team.read']);
  assert.deepEqual(['agenda', 'pacientes', 'propuestas', 'caja', 'inventario', 'precios', 'reportes', 'nube', 'configuracion'].filter(r => N.allowed(r, finance)),
    ['propuestas', 'caja', 'reportes', 'configuracion']);
});

test('las plantillas de rol ven lo que su trabajo necesita', () => {
  const routesFor = key => { const p = RA.permissionsFor(RA.applyTemplate(RA.templateByKey(key), {})); return Object.keys(N.RULES).filter(r => N.allowed(r, ctxOf(Array.isArray(p) ? p : Object.keys(p)))); };
  assert.deepEqual(routesFor('reception'), ['agenda', 'pacientes', 'propuestas', 'caja', 'reportes', 'clinica', 'configuracion']);
  assert.ok(routesFor('dentist').includes('agenda') && routesFor('dentist').includes('pacientes') && !routesFor('dentist').includes('caja'));
  assert.deepEqual(routesFor('blank'), []);
  assert.equal(routesFor('admin').length, Object.keys(N.RULES).length, 'administración ve todo');
});

test('vista previa del menú para el editor de roles', () => {
  const view = N.preview(['patients.read']);
  assert.deepEqual(view.shown.map(m => m.route), ['pacientes']);
  assert.ok(view.hidden.some(m => m.route === 'agenda'));
  assert.deepEqual(N.preview([]).shown, []);
});

test('el editor de roles: ancho real, aviso de propietario, vista previa y refresco del menú', () => {
  const admin = read('smyl-clinic-admin.js'), css = read('smyl-clinic-admin.css');
  assert.match(css, /dialog\.clinic-admin-dialog\.is-role\[data-smyl-dialog-system="true"\][^{]*\{width:min\(1080px,calc\(100vw - 48px\)\)!important/);
  assert.match(admin, /ca-role-owner-note/);
  assert.match(admin, /u\.rol === 'dueño'/);
  assert.match(admin, /SmylAccessNav/);
  assert.match(admin, /window\.dispatchEvent\(new Event\('smyl:roles-changed'\)\)/);
  assert.doesNotMatch(admin, /debe recargar la página para ver su menú/);
});

test('sólo lectura, sin almacenamiento local, y publicado en web, móvil y PWA', () => {
  const src = read('smyl-access-nav.js');
  assert.doesNotMatch(src, /localStorage|sessionStorage|indexedDB|innerHTML/);
  assert.doesNotMatch(src, /\.(insert|update|upsert|delete|rpc)\(/);
  assert.match(src, /r\.active !== false/, 'sólo roles activos, igual que el servidor');
  for (const file of ['app.html', 'mobile/www/app.html']) { const html = read(file); assert.match(html, /smyl-access-nav\.css\?v=1/); assertAssetVersionAtLeast(html, 'smyl-access-nav.js', 1); }
  for (const file of ['sw.js', 'mobile/www/sw.js']) { const sw = read(file); assert.match(sw, /smyl-access-nav\.css\?v=1/); assertAssetVersionAtLeast(sw, 'smyl-access-nav.js', 1); }
  assert.match(read('mobile/scripts/sync-web.js'), /smyl-access-nav\.js/);
  for (const f of ['smyl-access-nav.js', 'smyl-access-nav.css', 'smyl-clinic-admin.js', 'smyl-clinic-admin.css']) assert.equal(read(f), read('mobile/www/' + f), f);
  assert.match(read('smyl-access-nav.css'), /\[data-access-hidden\]\{display:none!important\}/);
});
