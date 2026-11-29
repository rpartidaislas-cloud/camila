import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const RA = require('../smyl-role-access.js');
const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

// Claves que la base acepta hoy (restricción smyl_role_permissions_permission_key_check y sus ampliaciones).
const cloud = read('supabase/migrations/20261116170000_smyl_cloud_v1.sql');
const constraint = cloud.slice(cloud.indexOf('permission_key in ('), cloud.indexOf('));', cloud.indexOf('permission_key in (')));
const ALLOWED = new Set([...constraint.matchAll(/'([a-z]+\.[a-z.]+)'/g)].map(m => m[1]));
for (const k of ['inventory.request', 'inventory.central', 'inventory.receive', 'inventory.costs', 'branches.all']) ALLOWED.add(k);

test('toda clave que la pantalla administra existe en la base', () => {
  assert.ok(ALLOWED.size > 40);
  for (const key of Object.keys(RA.MANAGED)) assert.ok(ALLOWED.has(key), `${key} no está permitida por la base`);
});

test('ninguna función de la pantalla anterior queda inalcanzable', () => {
  const old = ['clinic.read', 'clinic.manage', 'team.read', 'team.manage', 'audit.read', 'patients.read', 'patients.manage', 'schedule.read', 'schedule.manage',
    'clinical.read', 'clinical.write', 'clinical.approve', 'proposal.read', 'proposal.write', 'proposal.approve', 'proposal.followup',
    'finance.read', 'finance.manage', 'finance.cash', 'finance.cash.supervise', 'finance.invoice', 'finance.refund',
    'inventory.read', 'inventory.manage', 'inventory.consume', 'inventory.adjust', 'inventory.purchase', 'inventory.costs',
    'catalog.manage', 'catalog.prices', 'settings.manage', 'cloud.read', 'cloud.upload', 'cloud.manage', 'cloud.share'];
  for (const key of old) assert.ok(RA.MANAGED[key], `${key} debe poder concederse desde la pantalla`);
  // Las que antes no tenían pantalla ahora sí.
  for (const key of ['inventory.request', 'inventory.receive', 'inventory.central', 'branches.all']) assert.ok(RA.MANAGED[key], `${key} debe poder concederse`);
});

test('abrir y guardar un rol sin tocarlo no cambia sus permisos (ida y vuelta)', () => {
  const roles = [
    ['patients.read', 'finance.read', 'finance.manage', 'finance.cash', 'finance.invoice'],
    ['inventory.read', 'inventory.manage', 'inventory.adjust', 'inventory.purchase', 'inventory.costs'],
    ['inventory.read', 'inventory.manage'],                       // administrar sin ajustar/comprar
    ['patients.manage'],                                          // editar sin ver: no se pierde
    ['finance.manage', 'finance.read'],                           // cobrar sin caja
    ['clinic.read', 'messages.read', 'messages.respond', 'messages.manage'], // messages.* se conserva
    RA.AREAS.flatMap(a => a.levels.at(-1).perms).concat(RA.SPECIALS.map(s => s.key))
  ];
  for (const keys of roles) {
    const sel = RA.analyze(keys);
    const saved = RA.permissionsFor(sel);
    const expected = [...new Set(keys)].sort();
    // Guardar puede completar lo que un nivel exige (p. ej. leer para editar) pero nunca quitar nada.
    for (const key of expected) assert.ok(saved.includes(key), `se perdió ${key} en ${JSON.stringify(keys)}`);
    assert.deepEqual(RA.permissionsFor(RA.analyze(saved)), saved, 'guardar dos veces da lo mismo');
  }
});

test('elegir un nivel concede exactamente las claves de ese nivel y lo reconoce al volver a abrir', () => {
  for (const area of RA.AREAS) {
    for (const level of area.levels) {
      const saved = RA.permissionsFor({ levels: { [area.key]: level.id }, extras: [], rest: [] });
      assert.deepEqual(saved, [...level.perms].sort());
      assert.equal(RA.analyze(saved).levels[area.key], level.id, `${area.key}/${level.id}`);
    }
  }
});

test('un permiso del área que el nivel no cubre se muestra como especial y no se pierde', () => {
  const sel = RA.analyze(['finance.read', 'finance.manage']);
  assert.equal(sel.levels.finance, 'view');
  assert.deepEqual(sel.extras, ['finance.manage']);
  assert.ok(RA.permissionsFor(sel).includes('finance.manage'));
});

test('las claves ajenas a la pantalla (messages.*) se conservan y no se pueden inyectar extras desconocidos', () => {
  const sel = RA.analyze(['messages.read', 'patients.read']);
  assert.deepEqual(sel.rest, ['messages.read']);
  assert.deepEqual(RA.permissionsFor({ levels: {}, extras: ['hack.all'], rest: sel.rest }), ['messages.read']);
});

test('las plantillas solo usan niveles y permisos válidos y los 6 perfiles pedidos más «Vacío» existen', () => {
  assert.deepEqual(RA.TEMPLATES.map(t => t.label), ['Recepción', 'Dentista', 'Asistente', 'Finanzas', 'Inventario', 'Administrador', 'Vacío']);
  const specials = new Set(RA.SPECIALS.map(s => s.key));
  for (const tpl of RA.TEMPLATES) {
    for (const [area, level] of Object.entries(tpl.levels)) {
      const a = RA.areaByKey(area);
      assert.ok(a, `${tpl.key}: área ${area}`);
      assert.ok(a.levels.some(l => l.id === level), `${tpl.key}: nivel ${area}/${level}`);
    }
    for (const key of tpl.extras) assert.ok(specials.has(key), `${tpl.key}: especial ${key}`);
    for (const scope of Object.values(tpl.scopes)) assert.ok(RA.SCOPE_ORDER.includes(scope));
    const keys = RA.permissionsFor(RA.applyTemplate(tpl, { rest: [] }));
    for (const key of keys) assert.ok(ALLOWED.has(key), `${tpl.key}: ${key}`);
  }
  assert.deepEqual(RA.permissionsFor(RA.applyTemplate(RA.templateByKey('blank'), { rest: [] })), []);
});

test('Finanzas ve costos y recepción no; el administrador lo tiene todo', () => {
  const keys = key => RA.permissionsFor(RA.applyTemplate(RA.templateByKey(key), { rest: [] }));
  assert.ok(keys('finance').includes('inventory.costs'));
  assert.ok(keys('inventory').includes('inventory.costs'));
  for (const key of ['reception', 'dentist', 'assistant']) assert.ok(!keys(key).includes('inventory.costs'), key);
  const admin = RA.analyze(keys('admin'));
  for (const area of RA.AREAS) assert.equal(admin.levels[area.key], area.levels.at(-1).id, `admin: ${area.key} al máximo`);
  for (const special of RA.SPECIALS) assert.ok(keys('admin').includes(special.key), `admin sin ${special.key}`);
});

test('aplicar una plantilla conserva las claves ajenas a la pantalla', () => {
  const next = RA.applyTemplate(RA.templateByKey('reception'), { rest: ['messages.read'] });
  assert.ok(RA.permissionsFor(next).includes('messages.read'));
});

test('el resumen lista las áreas con acceso y cuenta los permisos especiales', () => {
  const info = RA.summary(RA.analyze(['patients.read', 'patients.manage', 'finance.invoice']));
  assert.deepEqual(info.chips, [{ area: 'Pacientes', level: 'Ver y editar' }]);
  assert.equal(info.specials, 1);
  assert.equal(RA.summary(RA.analyze([])).empty, true);
});

test('cada nivel incluye lo del primero: editar siempre implica ver', () => {
  for (const area of RA.AREAS) {
    const base = area.levels[0].perms;
    for (const level of area.levels.slice(1)) for (const key of base) assert.ok(level.perms.includes(key), `${area.key}/${level.id} debe incluir ${key}`);
  }
});
