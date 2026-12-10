import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const read = (file) => fs.readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const S = require('../smyl-inventory-simple.js');

test('la sugerencia por nombre distingue piezas, envases e instrumental', () => {
  const cases = [['Resina compuesta A2', 'container'], ['adhesivo universal', 'container'], ['Gel blanqueador', 'container'], ['Ácido grabador', 'container'], ['Cemento de resina', 'container'],
    ['Guantes de nitrilo', 'piece'], ['Agujas cortas', 'piece'], ['Cartuchos de anestesia', 'piece'], ['Cubrebocas', 'piece'], ['Microbrush', 'piece'],
    ['Fresas de diamante', 'tool'], ['Espejos dentales', 'tool'], ['Explorador', 'tool'], ['Producto raro', null], ['ab', null], ['', null], [null, null]];
  for (const [name, expected] of cases) assert.equal(S.suggestMode(name), expected, String(name));
  assert.equal(S.suggestMode('Angel'), null, '«gel» dentro de otra palabra no cuenta');
});

test('la unidad la fija el modo de uso y nunca es gramo ni mililitro', () => {
  assert.equal(S.unitFor('container'), 'envase');
  assert.equal(S.unitFor('piece'), 'pieza');
  assert.equal(S.unitFor('tool'), 'pieza');
  assert.equal(S.unitFor('algo'), 'pieza');
  for (const m of S.MODES) assert.doesNotMatch(m.unit + m.counted, /gramo|\bml\b|mililitro/i);
});

test('un solo número de aviso: el objetivo se calcula y los conteos aceptan coma', () => {
  assert.equal(S.targetFor(3), 6);
  assert.equal(S.targetFor(0), 0);
  assert.equal(S.targetFor(''), 0);
  assert.equal(S.parseCount('2,5'), 2.5);
  assert.equal(S.parseCount(' 4 '), 4);
  assert.equal(S.parseCount(''), null);
  assert.ok(Number.isNaN(S.parseCount('abc')));
  assert.ok(Number.isNaN(S.parseCount('-1')));
});

test('el catálogo inicial es consistente: nombres únicos, modos y categorías válidas, y cada uno coincide con su sugerencia', () => {
  const names = new Set();
  assert.ok(S.STARTER.length >= 25);
  for (const p of S.STARTER) {
    assert.ok(!names.has(S.norm(p.name)), 'nombre repetido: ' + p.name); names.add(S.norm(p.name));
    assert.ok(S.MODES.some((m) => m.id === p.mode), p.name);
    assert.ok(S.CATEGORIES.includes(p.category), p.name + ' → ' + p.category);
    assert.equal(S.suggestMode(p.name), p.mode, 'la sugerencia por nombre coincide con el catálogo: ' + p.name);
  }
  assert.ok(S.STARTER.some((p) => p.mode === 'container') && S.STARTER.some((p) => p.mode === 'tool'));
});

test('el alta usa el formulario completo dentro de «Más opciones», manda usage_mode solo si la base lo soporta y no cambia lo que ya existe', () => {
  const inv = read('smyl-inventory.js');
  assert.match(inv, /function ensureUsageMode\(\)/);
  assert.match(inv, /select\('usage_mode'\)\.limit\(1\)/, 'detecta si la columna existe antes de mostrar la pregunta');
  assert.match(inv, /if\(typeof editId==='string'\|\|!window\.SmylInventorySimple\)return openItemForm\(editId,false\)/, 'editar conserva el formulario de siempre');
  assert.match(inv, /if\(modeReady&&f\.elements\.usageMode\)payload\.usage_mode=f\.elements\.usageMode\.value/);
  assert.match(inv, /class="inventory-more"|more\.className='inventory-more'/);
  assert.match(inv, /simple\?'Escribe el nombre del producto\.'/);
  assert.match(inv, /if\(simpleApi\)simpleApi\.sync\(\)/);
  assert.match(inv, /openStarter/);
  const mod = read('smyl-inventory-simple.js');
  assert.match(mod, /smyl_create_inventory_item/);
  assert.match(mod, /usage_mode: c\.p\.mode/);
  assert.doesNotMatch(mod, /\.insert\(|\.update\(|\.delete\(/, 'solo usa la función del servidor, sin tocar tablas');
  assert.match(mod, /ctx\.state\.canAdjust|s\.canAdjust/, 'respeta el permiso de ajustar para existencias');
});

test('el módulo se publica antes que el inventario en web, móvil y PWA, con copias idénticas', () => {
  for (const f of ['app.html', 'mobile/www/app.html']) {
    assert.match(read(f), /<script defer src="smyl-inventory-simple\.js\?v=1"><\/script>\s*<script defer src="smyl-inventory\.js\?v=26"><\/script>/, f);
  }
  for (const f of ['sw.js', 'mobile/www/sw.js']) assert.match(read(f), /'\/camila\/smyl-inventory-simple\.js\?v=1'/, f);
  assert.match(read('mobile/scripts/sync-web.js'), /smyl-inventory-simple\.js/);
  for (const f of ['smyl-inventory-simple.js', 'smyl-inventory.js', 'smyl-inventory.css', 'sw.js', 'app.html']) assert.equal(read(f), read('mobile/www/' + f), f);
});
