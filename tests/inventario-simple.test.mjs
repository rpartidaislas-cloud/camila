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
    assert.match(read(f), /<script defer src="smyl-inventory-simple\.js\?v=5"><\/script>\s*<script defer src="smyl-inventory\.js\?v=30"><\/script>/, f);
  }
  for (const f of ['sw.js', 'mobile/www/sw.js']) assert.match(read(f), /'\/camila\/smyl-inventory-simple\.js\?v=5'/, f);
  assert.match(read('mobile/scripts/sync-web.js'), /smyl-inventory-simple\.js/);
  for (const f of ['smyl-inventory-simple.js', 'smyl-inventory.js', 'smyl-inventory.css', 'sw.js', 'app.html']) assert.equal(read(f), read('mobile/www/' + f), f);
});

test('fase 2: elegir ubicación y lote, dejar en cero y los textos de «Quedan»', () => {
  const snap = [{ item_id: 'a', location_id: 'L1', on_hand: 2 }, { item_id: 'a', location_id: 'L2', on_hand: 5 }, { item_id: 'b', location_id: 'L1', on_hand: 0 }];
  assert.equal(S.totalOnHand(snap, 'a'), 7);
  assert.equal(S.totalOnHand(snap, 'zzz'), 0);
  assert.equal(S.pickStockRow(snap, 'a').location_id, 'L2', 'sale de la ubicación con más existencia');
  assert.equal(S.pickStockRow(snap, 'b'), null, 'sin existencia no hay de dónde terminar uno');
  const lots = [{ item_id: 'a', location_id: 'L1', lot_id: 'old', on_hand: 2, expires_on: '2026-01-01' }, { item_id: 'a', location_id: 'L1', lot_id: 'soon', on_hand: 2, expires_on: '2027-06-01' },
    { item_id: 'a', location_id: 'L1', lot_id: 'late', on_hand: 2, expires_on: '2028-06-01' }, { item_id: 'a', location_id: 'L1', lot_id: 'none', on_hand: 2, expires_on: null }];
  assert.equal(S.pickLot(lots, 'a', 'L1', 1, '2026-12-11').lot_id, 'soon', 'el vigente que caduca primero; nunca uno caducado');
  assert.equal(S.pickLot(lots, 'a', 'L2', 1, '2026-12-11'), null);
  assert.equal(S.pickLot(lots, 'a', 'L1', 3, '2026-12-11'), null, 'no hay lote con tanta existencia');
  const zero = S.zeroLines({ id: 'a', track_lot: true }, { location_id: 'L1', on_hand: 8 }, lots);
  assert.equal(zero.length, 4); assert.ok(zero.every((l) => l.quantity === 2 && l.lot_id));
  assert.deepEqual(S.zeroLines({ id: 'a', track_lot: false }, { location_id: 'L1', on_hand: 3 }, []), [{ item_id: 'a', lot_id: null, quantity: 3, unit_cost: null }]);
  assert.equal(S.quedanText(1, 'container'), 'Quedan 1 envase');
  assert.equal(S.quedanText(3, 'container'), 'Quedan 3 envases');
  assert.equal(S.quedanText(0, 'piece'), 'Quedan 0 piezas');
  assert.equal(S.FINISH_REASON, 'Se terminó un envase');
  assert.equal(S.DEPLETED_REASON, 'Se agotó: ya no hay más');
});

test('fase 2: «Se terminó» y «Ya no hay más» usan el registro de movimientos y sus permisos; la tarjeta solo aparece con permiso', () => {
  const inv = read('smyl-inventory.js');
  assert.match(inv, /async function finishOne\(itemId\)/);
  assert.match(inv, /p_movement_type:'consumption'[^}]*p_patient_id:null[^}]*p_reason:S\.FINISH_REASON[^}]*quantity:1/, '«Se terminó» es un consumo de un envase sin paciente');
  assert.match(inv, /if\(!state\.canConsume\)throw new Error\('Tu rol puede consultar inventario, pero no registrar consumos\.'\)/);
  assert.match(inv, /p_movement_type:'adjustment_out'[^}]*p_reason:S\.DEPLETED_REASON/, '«Ya no hay más» deja en cero con un ajuste de salida');
  assert.match(inv, /if\(!state\.canAdjust\)throw new Error\('Hay '/, 'sin permiso de ajustar no se puede dejar en cero');
  assert.match(inv, /openRanOut:function\(\)\{return openRanOutFlow\(\);\},forecastFor:forecastFor,finishItem:finishOne,depletedItem:depletedItem/);
  assert.match(inv, /if\(!state\.canConsume\)\{notify\('Tu rol puede consultar inventario, pero no registrar consumos\.','error'\);return false;\}/);
  const ux = read('smyl-inventory-ux.js');
  assert.match(ux, /data-act="finished">Se terminó un envase/);
  assert.match(ux, /it\.usage_mode === 'container'/, '«Se terminó» solo en productos que duran varios pacientes');
  assert.match(ux, /data-act="depleted">Ya no hay más/);
  assert.match(ux, /c\.confirm\(\{ title: '¿Ya no hay '/, '«Ya no hay más» pide confirmación');
  const tools = read('smyl-clinical-tools.js');
  assert.match(tools, /id: 'inventory-ranout', label: 'Se acabó un producto'/);
  assert.match(tools, /perms\.includes\('inventory\.read'\) && \(perms\.includes\('inventory\.consume'\) \|\| perms\.includes\('inventory\.manage'\)\)/);
  assert.match(tools, /b\.hidden = true/, 'oculta hasta confirmar el permiso');
  assert.doesNotMatch(read('smyl-inventory-simple.js'), /\.insert\(|\.update\(|\.delete\(/);
  for (const f of ['smyl-inventory.js', 'smyl-inventory-ux.js', 'smyl-inventory-simple.js', 'smyl-clinical-tools.js', 'smyl-clinical-tools.css', 'smyl-inventory.css']) assert.equal(read(f), read('mobile/www/' + f), f);
});

test('fase 3: «se acaba en N semanas» sale de los «Se terminó»; con pocos datos no inventa una cifra', () => {
  const now = Date.parse('2026-12-11T12:00:00Z'), ago = (d) => new Date(now - d * 86400000).toISOString();
  const events = [{ item_id: 'a', at: ago(40), qty: 1 }, { item_id: 'a', at: ago(20), qty: 1 }, { item_id: 'a', at: ago(5), qty: 1 }, { item_id: 'b', at: ago(3), qty: 1 }];
  const ok = S.forecast({ events, itemId: 'a', stock: 2, now, createdAt: ago(200) });
  assert.equal(ok.state, 'ok');
  assert.equal(ok.containers, 3);
  assert.match(ok.text, /^Se acaba en unas \d+ semanas$/);
  assert.match(ok.detail, /Usas 1 envase cada \d+ días \(3 envases en 8 semanas\)/);
  assert.equal(S.forecast({ events, itemId: 'b', stock: 2, now, createdAt: ago(200) }).state, 'few', 'un solo envase no basta para estimar');
  assert.equal(S.forecast({ events, itemId: 'a', stock: 2, now, createdAt: ago(5) }).state, 'few', 'un producto nuevo (menos de 14 días) todavía no tiene historial');
  const out = S.forecast({ events, itemId: 'a', stock: 0, now });
  assert.deepEqual([out.state, out.text], ['out', 'Ya no hay']);
  const fast = S.forecast({ events: Array.from({ length: 12 }, (_, i) => ({ item_id: 'a', at: ago(i * 4 + 1), qty: 1 })), itemId: 'a', stock: 2, now, createdAt: ago(300) });
  assert.equal(fast.short, true, 'avisa cuando quedan 4 semanas o menos'); assert.match(fast.detail, /Usas cerca de 1\.5 envases por semana/);
  assert.equal(S.forecast({ events, itemId: 'a', stock: 500, now, createdAt: ago(200) }).text, 'Se acaba en más de 6 meses');
});

test('fase 3: los envases corregidos (reversa) no cuentan y el rendimiento pide datos suficientes', () => {
  const rows = [{ reason: S.FINISH_REASON, occurred_at: '2026-12-01T10:00:00Z', lines: [{ item_id: 'a', quantity: 1 }] },
    { reason: S.FINISH_REASON, reversed: true, occurred_at: '2026-12-02T10:00:00Z', lines: [{ item_id: 'a', quantity: 1 }] },
    { reason: S.FINISH_REASON, reversal_of: 'x', occurred_at: '2026-12-03T10:00:00Z', lines: [{ item_id: 'a', quantity: 1 }] },
    { reason: 'Material utilizado', occurred_at: '2026-12-04T10:00:00Z', lines: [{ item_id: 'a', quantity: 1 }] }];
  assert.equal(S.finishEvents(rows).length, 1);
  assert.equal(S.yieldPerContainer(30, 3), 10);
  assert.equal(S.yieldPerContainer(4, 3), null, 'pocas citas');
  assert.equal(S.yieldPerContainer(30, 1), null, 'un solo envase');
});

test('fase 3: la lista y la ficha muestran el aviso solo en productos de envase y sin pedir captura', () => {
  const inv = read('smyl-inventory.js');
  assert.match(inv, /p_search:S\.FINISH_REASON,p_types:\['consumption'\]/, 'lee solo los «Se terminó»');
  assert.match(inv, /if\(!item\|\|item\.usage_mode!=='container'\)return;\s*var f=forecastOf\(item\);if\(f\.state!=='ok'\|\|!f\.short\)return;/, 'en la lista solo cuando queda poco');
  assert.match(inv, /warmForecast\(\);/);
  assert.match(inv, /state\.finishEvents=null;\s*await postMovement\(newScope\('finish'\)/, 'un nuevo «Se terminó» refresca el cálculo');
  const ux = read('smyl-inventory-ux.js');
  assert.match(ux, /data-ficha-forecast/); assert.match(ux, /Cuándo se acaba/);
  assert.match(ux, /Aún no hay suficientes datos para estimar/);
  for (const f of ['smyl-inventory.js', 'smyl-inventory-ux.js', 'smyl-inventory-simple.js', 'smyl-inventory.css']) assert.equal(read(f), read('mobile/www/' + f), f);
});

test('fase 4: el kit se descuenta solo únicamente cuando todo se gasta completo y alcanza', () => {
  
  const items = [
    { id: 'a', name: 'Guantes', usage_mode: 'piece', active: true },
    { id: 'b', name: 'Anestesia', usage_mode: 'piece', active: true },
    { id: 'c', name: 'Resina', usage_mode: 'container', active: true },
    { id: 'd', name: 'Lote', usage_mode: 'piece', active: true, track_lot: true }
  ];
  const locations = [{ id: 'L1', active: true }];
  const snapshot = [{ item_id: 'a', location_id: 'L1', on_hand: 10 }, { item_id: 'b', location_id: 'L1', on_hand: 2 }, { item_id: 'c', location_id: 'L1', on_hand: 3 }, { item_id: 'd', location_id: 'L1', on_hand: 5 }];
  const plan = k => S.autoKitPlan({ kit: k, items, locations, snapshot });
  const ok = plan([{ item_id: 'a', expected_quantity: 2 }, { item_id: 'b', expected_quantity: 1 }]);
  assert.equal(ok.ok, true); assert.equal(ok.location_id, 'L1'); assert.deepEqual(ok.lines.map(l => [l.item_id, l.quantity]), [['a', 2], ['b', 1]]);
  assert.equal(plan([]).reason, 'sin_kit');
  assert.equal(plan([{ item_id: 'a', expected_quantity: 1 }, { item_id: 'c', expected_quantity: 1 }]).reason, 'no_completo');
  assert.equal(plan([{ item_id: 'd', expected_quantity: 1 }]).reason, 'controles');
  assert.equal(plan([{ item_id: 'b', expected_quantity: 3 }]).reason, 'existencia');
  assert.equal(plan([{ item_id: 'zz', expected_quantity: 1 }]).reason, 'producto');
  assert.equal(plan([{ item_id: 'a', expected_quantity: 0 }]).reason, 'cantidad');
  assert.equal(plan([{ item_id: 'a', expected_quantity: 1 }, { item_id: 'a', expected_quantity: 1 }]).reason, 'cantidad');
  assert.equal(S.autoKitPlan({ kit: [{ item_id: 'a', expected_quantity: 1 }], items, locations: [{ id: 'L1' }, { id: 'L2' }], snapshot }).reason, 'ubicaciones');
  assert.equal(S.autoKitPlan({ kit: [{ item_id: 'a', expected_quantity: 1 }], items, locations: [{ id: 'L1' }, { id: 'L2', active: false }], snapshot }).ok, true);
});

test('fase 4: cableado del descuento automático, la preparación en 2 pasos y el conteo', () => {
  const js = fs.readFileSync(new URL('../smyl-inventory.js', import.meta.url), 'utf8');
  const ux = fs.readFileSync(new URL('../smyl-inventory-ux.js', import.meta.url), 'utf8');
  assert.match(js, /var auto=await autoDeductKit\(app\);\s*if\(auto\)\{autoDeductToast\(auto\);return;\}/);
  assert.match(js, /materialState\(st\)!=='pending'\)return null;\s*var id=await postMovement\('autokit:'\+app\.id/);
  assert.match(js, /p_reason:S\.AUTO_REASON/);
  assert.match(js, /data-undo/);
  assert.doesNotMatch(ux, /key: 'minimums'|key: 'suppliers'/);
  assert.match(ux, /locs\.length \? \[\] : \[/);
  assert.match(js, /locs\.length===1\?locs\[0\]\.id/);
});

test('fase 5: el conteo rápido pide una cifra por producto sin lote y solo guarda diferencias', () => {
  const items = [
    { id: 'a', name: 'Guantes', usage_mode: 'piece', active: true }, { id: 'b', name: 'Anestesia', usage_mode: 'piece', active: true },
    { id: 'c', name: 'Resina', usage_mode: 'container', active: true, track_lot: true }, { id: 'd', name: 'Fresa', usage_mode: 'tool', active: true },
    { id: 'e', name: 'Viejo', usage_mode: 'piece', active: false }, { id: 'f', name: 'Adhesivo', usage_mode: 'container', active: true }
  ];
  const lots = ['a', 'b', 'c', 'd', 'e', 'f'].map((id, i) => ({ item_id: id, location_id: 'L1', lot_id: id === 'c' ? 'lote1' : null, on_hand: i + 1 }))
    .concat([{ item_id: 'a', location_id: 'L2', lot_id: null, on_hand: 99 }]);
  const rows = S.quickCountRows({ items, lots, locationId: 'L1' });
  assert.deepEqual(rows.map(r => r.item_id), ['f', 'b', 'a'].sort((x, y) => ({ a: 'Guantes', b: 'Anestesia', f: 'Adhesivo' }[x]).localeCompare({ a: 'Guantes', b: 'Anestesia', f: 'Adhesivo' }[y], 'es')), 'sin lote, sin instrumental ni inactivos, en orden alfabético');
  assert.equal(rows.find(r => r.item_id === 'a').system, 1, 'solo la ubicación elegida');
  const lines = S.quickCountLines(rows, { a: '1', b: '5', f: '', zz: '3' });
  assert.deepEqual(lines, [{ item_id: 'b', lot_id: null, counted: 5, expected: 2 }], 'igual o vacío no genera ajuste');
  assert.deepEqual(S.quickCountLines(rows, { a: '2,5' }).map(l => l.counted), [2.5]);
  assert.deepEqual(S.quickCountLines(rows, { a: 'abc', b: '-1' }), [], 'texto o negativo no se guardan');
  const day = 86400000, now = Date.parse('2026-12-12T12:00:00Z');
  assert.deepEqual(S.countDue(null, now), { due: true, never: true, days: null });
  assert.equal(S.countDue(new Date(now - 6 * day).toISOString(), now).due, false);
  assert.equal(S.countDue(new Date(now - 7 * day).toISOString(), now).due, true);
  assert.match(S.countDueText(S.countDue(new Date(now - 9 * day).toISOString(), now)), /Hace 9 días/);
  assert.match(S.countDueText(S.countDue(null, now)), /Aún no/);
});

test('fase 5: cableado del conteo rápido semanal', () => {
  const js = read('smyl-inventory.js');
  assert.match(js, /id="inventory-weekly"/);
  assert.match(js, /warmForecast\(\);renderWeekly\(\);/);
  assert.match(js, /rpc\('smyl_post_inventory_count',Object\.assign\(\{p_id:op\.id,p_idempotency_key:op\.key\},params\)\);release\(scope\);rememberCount\(\)/);
  assert.match(js, /p_reason:'Conteo rápido '/);
  assert.match(js, /quick\.hidden=!state\.canAdjust/);
  assert.match(js, /if\(!S\|\|!state\.canAdjust\|\|!state\.loaded/);
});
