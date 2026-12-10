// Núcleo del laboratorio de segmentación en radiografías (segmentacion-rx-core.js). Imágenes 100 % sintéticas.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const C = require('../segmentacion-rx-core.js');
const Contracts = require('../smyl-radiograph-contracts.js');

const W = 320, H = 200;
const ellipse = (cx, cy, rx, ry, w = W, h = H) => { const m = new Uint8Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1) m[y * w + x] = 1; return m; };

test('contorno exterior de una elipse: área fiel y ≤64 vértices aceptados por el contrato real', () => {
  const mask = ellipse(160, 100, 40, 70);
  const result = C.maskToPolygon(mask, W, H, [160, 100]);
  assert.ok(result, 'hay polígono');
  assert.ok(result.geometry.points.length >= 3 && result.geometry.points.length <= 64, 'vértices: ' + result.geometry.points.length);
  assert.equal(Contracts.isGeometry(result.geometry, false), true, 'el contrato de SMYL lo acepta');
  const exact = Math.PI * 40 * 70, poly = C.polygonArea(result.pixels);
  assert.ok(Math.abs(poly - exact) / exact < 0.04, `área del polígono ${poly} vs ${exact}`);
  const back = C.polygonToMask(result.pixels, W, H);
  assert.ok(C.iou(back, mask) > 0.94, 'IoU polígono↔máscara ' + C.iou(back, mask));
});

test('formas complejas (cóncavas) también bajan a ≤64 vértices y conservan la forma', () => {
  const m = new Uint8Array(W * H);
  for (let y = 40; y < 160; y++) for (let x = 100; x < 220; x++) { const notch = x > 140 && x < 180 && y < 110; if (!notch) m[y * W + x] = 1; }
  const result = C.maskToPolygon(m, W, H, [110, 150], { smooth: false });
  assert.ok(result.geometry.points.length <= 64);
  assert.ok(C.iou(C.polygonToMask(result.pixels, W, H), m) > 0.95);
  assert.equal(Contracts.isGeometry(result.geometry, false), true);
});

test('componentAt conserva la región de la indicación; fillHoles tapa huecos', () => {
  const a = ellipse(70, 100, 25, 25), b = ellipse(240, 100, 25, 25), both = a.map((v, i) => v | b[i]);
  const picked = C.componentAt(both, W, H, [240, 100]);
  assert.equal(picked.pieces, 2);
  assert.ok(C.iou(picked.mask, b) > 0.99);
  const ring = ellipse(160, 100, 40, 40), hole = ellipse(160, 100, 12, 12);
  const holed = ring.map((v, i) => v && !hole[i] ? 1 : 0);
  assert.ok(C.count(C.fillHoles(holed, W, H)) > C.count(holed));
  assert.ok(C.iou(C.fillHoles(holed, W, H), ring) > 0.99);
});

test('métricas: IoU, Dice, traslape y distancia de contorno', () => {
  const a = ellipse(120, 100, 40, 40), b = ellipse(135, 100, 40, 40);
  assert.equal(C.iou(a, a), 1);
  assert.equal(C.dice(a, a), 1);
  assert.ok(C.iou(a, b) < 1 && C.iou(a, b) > 0.6);
  assert.ok(C.dice(a, b) > C.iou(a, b), 'Dice ≥ IoU');
  assert.ok(C.overlapFraction(a, b) > 0.5);
  const circle = (cx) => Array.from({ length: 64 }, (_, i) => [cx + 40 * Math.cos(i * Math.PI / 32), 100 + 40 * Math.sin(i * Math.PI / 32)]);
  const same = C.contourDistance(circle(120), circle(120));
  assert.ok(same.mean < 0.01 && same.hd95 < 0.01);
  const shifted = C.contourDistance(circle(120), circle(125));
  assert.ok(shifted.hd95 > 3 && shifted.hd95 <= 5.1, 'hd95 ' + shifted.hd95);
  assert.equal(C.consensus([a]), null);
  assert.ok(C.consensus([a, a, a]) === 1);
});

test('alertas: vacía, dispersa, borde y posible fusión de dientes', () => {
  assert.equal(C.sanityFlags(new Uint8Array(W * H), W, H, { pieces: 0 })[0].code, 'vacia');
  const tooth = ellipse(100, 100, 14, 40), wide = ellipse(160, 100, 34, 40);
  const flags = (m, info, ctx) => C.sanityFlags(m, W, H, info, ctx).map(f => f.code);
  assert.deepEqual(flags(tooth, { pieces: 1 }, { kind: 'tooth', siblingWidths: [28, 29, 30] }), []);
  assert.ok(flags(wide, { pieces: 1 }, { kind: 'tooth', siblingWidths: [28, 29, 30] }).includes('fusion'));
  assert.ok(flags(tooth, { pieces: 3 }, {}).includes('dispersa'));
  assert.ok(flags(ellipse(5, 100, 14, 40), { pieces: 1 }, {}).includes('borde'));
});

test('preprocesado para grises: invertir, contraste local y recorte «acercar»', () => {
  const gray = new Uint8Array(W * H).fill(100); gray[50] = 30;
  const inv = C.applyVariant(gray, W, H, 'invertida');
  assert.equal(inv[0], 155); assert.equal(inv[50], 225);
  const flat = new Uint8Array(W * H).fill(120), local = C.applyVariant(flat, W, H, 'contraste-local');
  assert.ok(local.every(v => Math.abs(v - (0.35 * 120 + 0.65 * 128)) <= 1), 'sin detalle local no inventa contraste');
  assert.equal(C.applyVariant(gray, W, H, 'original')[50], 30);
  assert.equal(C.grayToRgba(new Uint8Array([7])).join(), '7,7,7,255');
  const rect = C.cropWindow([[300, 190]], W, H);
  assert.ok(rect.x >= 0 && rect.y >= 0 && rect.x + rect.w <= W && rect.y + rect.h <= H);
  assert.ok(300 >= rect.x && 300 < rect.x + rect.w && 190 >= rect.y && 190 < rect.y + rect.h, 'la indicación queda dentro del recorte');
  const small = new Uint8Array(rect.w * rect.h).fill(1);
  assert.equal(C.count(C.pasteMask(small, rect, W, H)), rect.w * rect.h);
});

test('barrido de piezas: 32 permanentes en orden de lectura, 20 temporales; FDI válidos', () => {
  const seq = C.fdiSequence(false);
  assert.equal(seq.length, 32); assert.equal(new Set(seq).size, 32);
  assert.deepEqual([seq[0], seq[7], seq[8], seq[15], seq[16], seq[23], seq[24], seq[31]], ['18', '11', '21', '28', '38', '31', '41', '48']);
  assert.equal(C.fdiSequence(true).length, 20);
  assert.ok(seq.every(code => Contracts.isFdi(code) && C.isFdi(code)));
  assert.equal(C.isFdi('19'), false); assert.equal(C.isFdi('49'), false);
});

test('proporción de pérdida ósea: se mide a lo largo del eje, sin escala', () => {
  assert.equal(Math.round(C.boneLossRatio([10, 10], [10, 35], [10, 110]).percent), 25);
  assert.equal(Math.round(C.boneLossRatio([0, 0], [3, 40], [0, 100]).percent), 40, 'sólo cuenta la componente sobre el eje');
  assert.equal(C.boneLossRatio([5, 5], [6, 6], [5, 5]), null);
  assert.equal(C.boneLossRatio([0, 0], [0, 200], [0, 100]).clamped, true);
});

test('motor de práctica: segmenta una pieza clara, respeta negativos y caja', () => {
  const gray = new Uint8Array(W * H).fill(40);
  const left = ellipse(110, 100, 22, 50), right = ellipse(190, 100, 22, 50);
  for (let i = 0; i < gray.length; i++) if (left[i] || right[i]) gray[i] = 200;
  const one = C.practiceSegment(gray, W, H, { positives: [[110, 100]], negatives: [] });
  assert.ok(C.iou(one, left) > 0.95, 'IoU ' + C.iou(one, left));
  assert.equal(C.overlapFraction(one, right), 0, 'no invade la pieza vecina');
  const withBox = C.practiceSegment(gray, W, H, { positives: [], negatives: [], box: { x: 80, y: 40, w: 60, h: 120 } });
  assert.ok(C.iou(withBox, left) > 0.95);
  assert.equal(C.count(C.practiceSegment(gray, W, H, { positives: [], negatives: [] })), 0, 'sin indicación no hay máscara');
});

test('caja → puntos: positivos dentro, negativos fuera y dentro de la imagen', () => {
  const p = C.boxToPrompts({ x: 100, y: 40, w: 50, h: 120 }, W, H);
  assert.equal(p.positives.length, 3);
  assert.ok(p.positives.every(([x, y]) => x >= 100 && x <= 150 && y >= 40 && y <= 160));
  assert.ok(p.negatives.length >= 3 && p.negatives.every(([x, y]) => (x < 100 || x > 150 || y < 40 || y > 160) && x >= 0 && y >= 0 && x < W && y < H));
  assert.equal(C.boxToPrompts({ x: 0, y: 0, w: 40, h: 40 }, W, H).negatives.length, 2, 'descarta los negativos fuera de la imagen');
});

test('el núcleo no toca red ni almacenamiento', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../segmentacion-rx-core.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|document\./);
});

test('dedupeRegions: quita regiones repetidas o casi contenidas y conserva las distintas', () => {
  const w = 40, h = 20, rect = (x0, x1) => { const m = new Uint8Array(w * h); for (let y = 2; y < 18; y++) for (let x = x0; x < x1; x++) m[y * w + x] = 1; return m; };
  const items = [rect(0, 10), rect(1, 10), rect(0, 5), rect(15, 25), rect(30, 40)].map((mask) => ({ mask, area: mask.reduce((a, b) => a + b, 0) }));
  // 0 es la mayor; 1 casi igual (IoU alto); 2 está dentro de 0; 3 y 4 son distintas.
  assert.deepEqual(C.dedupeRegions(items).sort(), [0, 3, 4]);
  assert.deepEqual(C.dedupeRegions([]), []);
  assert.deepEqual(C.dedupeRegions(items, { maxIou: 1.01, maxContain: 1.01 }).length, 5, 'con umbrales imposibles no quita nada');
});

test('dedupeRegionsParts: una máscara que contiene ≥2 partes distintas se descarta y se conservan las partes', () => {
  const w = 40, h = 10, rect = (x0, x1) => { const m = new Uint8Array(w * h); for (let y = 2; y < 8; y++) for (let x = x0; x < x1; x++) m[y * w + x] = 1; return m; };
  const mk = (...ms) => ms.map((mask) => ({ mask, area: mask.reduce((a, b) => a + b, 0) }));
  const [big, a, b, far] = [rect(2, 24), rect(2, 12), rect(14, 24), rect(30, 36)];
  assert.deepEqual(C.dedupeRegions(mk(big, a, b, far)), [0, 3], 'la regla anterior borra las partes');
  const r = C.dedupeRegionsParts(mk(big, a, b, far)); assert.deepEqual(r.kept.sort(), [1, 2, 3]); assert.equal(r.merged, 1); assert.equal(r.repeated, 0);
  assert.deepEqual(C.dedupeRegionsParts(mk(big, far)).kept.sort(), [0, 1], 'sin partes, la grande se conserva');
  assert.deepEqual(C.dedupeRegionsParts(mk(big, rect(2, 5), rect(6, 8))).kept, [0], 'partes diminutas (ruido) no deshacen una pieza grande');
  assert.deepEqual(C.dedupeRegionsParts(mk(a, rect(3, 12))).kept.length, 1, 'repetidas siguen quitándose');
  assert.deepEqual(C.dedupeRegionsParts([]), { kept: [], merged: 0, repeated: 0 });
});
