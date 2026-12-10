/* SMYL · Laboratorio de segmentación en radiografías · núcleo (lógica pura, sin DOM ni red).
 *
 * Todo lo que no es interfaz ni modelo vive aquí para poder probarlo en Node:
 *   - máscaras: componente conectado, relleno de huecos, suavizado;
 *   - contorno exterior y simplificación a ≤64 vértices (contrato `polygon` de smyl-radiograph-contracts.js);
 *   - métricas: área, IoU/Dice, distancia de contorno (media y percentil 95), traslape entre piezas;
 *   - alertas anatómicas («posible fusión», «zona dispersa»…) y confianza por consenso;
 *   - preprocesado para grises (inversión, contraste local, gamma) y recorte «acercar»;
 *   - secuencia FDI del barrido de piezas y proporción de pérdida ósea (sin escala);
 *   - motor de práctica (crecimiento de región, NO es IA) para pruebas y uso sin modelo.
 * Las máscaras son Uint8Array de w*h con 0/1. Los polígonos en píxeles son [[x,y],…]. */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api; else root.SmylRxLabCore = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var MAX_VERTICES = 64;       // contrato de geometría
  var OVERLAP_LIMIT = 0.08;    // 8 %: traslape máximo permitido entre piezas del barrido
  var FUSION_RATIO = 1.6;      // ancho > 1,6 × mediana de las piezas ya aprobadas ⇒ posible fusión
  var DIRS = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];

  /* ── Máscaras ─────────────────────────────────────────────────────────────────────────────── */
  function count(mask) { var n = 0; for (var i = 0; i < mask.length; i++) n += mask[i] ? 1 : 0; return n; }

  function components(mask, w, h) {
    var labels = new Int32Array(w * h), sizes = [0], next = 0, queue = new Int32Array(w * h);
    for (var start = 0; start < mask.length; start++) {
      if (!mask[start] || labels[start]) continue;
      next += 1; var head = 0, tail = 0, size = 0; queue[tail++] = start; labels[start] = next;
      while (head < tail) {
        var p = queue[head++], x = p % w, y = (p - x) / w; size++;
        if (x > 0 && mask[p - 1] && !labels[p - 1]) { labels[p - 1] = next; queue[tail++] = p - 1; }
        if (x < w - 1 && mask[p + 1] && !labels[p + 1]) { labels[p + 1] = next; queue[tail++] = p + 1; }
        if (y > 0 && mask[p - w] && !labels[p - w]) { labels[p - w] = next; queue[tail++] = p - w; }
        if (y < h - 1 && mask[p + w] && !labels[p + w]) { labels[p + w] = next; queue[tail++] = p + w; }
      }
      sizes.push(size);
    }
    return { labels: labels, sizes: sizes, count: next };
  }

  // Conserva sólo el componente que contiene la indicación (o, si cae fuera, el más cercano; si no hay indicación, el mayor).
  function componentAt(mask, w, h, seed) {
    var info = components(mask, w, h), out = new Uint8Array(w * h);
    if (!info.count) return { mask: out, pieces: 0 };
    var pick = 0;
    if (seed) {
      var sx = Math.round(seed[0]), sy = Math.round(seed[1]), best = Infinity;
      var radius = Math.max(12, Math.round(Math.min(w, h) * 0.02));
      for (var dy = -radius; dy <= radius; dy++) for (var dx = -radius; dx <= radius; dx++) {
        var x = sx + dx, y = sy + dy; if (x < 0 || y < 0 || x >= w || y >= h) continue;
        var label = info.labels[y * w + x]; if (!label) continue;
        var d = dx * dx + dy * dy; if (d < best) { best = d; pick = label; }
      }
    }
    if (!pick) { var big = 0; for (var l = 1; l <= info.count; l++) if (info.sizes[l] > big) { big = info.sizes[l]; pick = l; } }
    for (var i = 0; i < out.length; i++) out[i] = info.labels[i] === pick ? 1 : 0;
    return { mask: out, pieces: info.count };
  }

  function fillHoles(mask, w, h) {
    var outside = new Uint8Array(w * h), queue = new Int32Array(w * h), head = 0, tail = 0;
    function push(p) { if (!mask[p] && !outside[p]) { outside[p] = 1; queue[tail++] = p; } }
    for (var x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
    for (var y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
    while (head < tail) {
      var p = queue[head++], px = p % w, py = (p - px) / w;
      if (px > 0) push(p - 1); if (px < w - 1) push(p + 1); if (py > 0) push(p - w); if (py < h - 1) push(p + w);
    }
    var out = new Uint8Array(mask);
    for (var i = 0; i < out.length; i++) if (!mask[i] && !outside[i]) out[i] = 1;
    return out;
  }

  function dilate(mask, w, h, r) { return morph(mask, w, h, r, true); }
  function erode(mask, w, h, r) { return morph(mask, w, h, r, false); }
  function morph(mask, w, h, r, grow) {
    var tmp = new Uint8Array(w * h), out = new Uint8Array(w * h);
    for (var y = 0; y < h; y++) {
      var row = y * w;
      for (var x = 0; x < w; x++) {
        var hit = grow ? 0 : 1;
        for (var k = -r; k <= r; k++) { var xx = x + k; var v = xx < 0 || xx >= w ? (grow ? 0 : 1) : mask[row + xx]; if (grow ? v : !v) { hit = grow ? 1 : 0; break; } }
        tmp[row + x] = hit;
      }
    }
    for (var x2 = 0; x2 < w; x2++) for (var y2 = 0; y2 < h; y2++) {
      var hit2 = grow ? 0 : 1;
      for (var k2 = -r; k2 <= r; k2++) { var yy = y2 + k2; var v2 = yy < 0 || yy >= h ? (grow ? 0 : 1) : tmp[yy * w + x2]; if (grow ? v2 : !v2) { hit2 = grow ? 1 : 0; break; } }
      out[y2 * w + x2] = hit2;
    }
    return out;
  }
  // Cierre y apertura suaves: quita rebabas de 1–2 px y sella grietas finas sin mover el borde de forma apreciable.
  function smooth(mask, w, h, r) { r = r || 1; return erode(dilate(erode(dilate(mask, w, h, r), w, h, r), w, h, r), w, h, r); }

  /* ── Contorno y simplificación ───────────────────────────────────────────────────────────── */
  // Contorno exterior de UNA región conexa (vecindad de Moore, criterio de parada de Jacob). Devuelve centros de píxel +0,5.
  function outerContour(mask, w, h) {
    var sx = -1, sy = -1;
    for (var i = 0; i < mask.length; i++) if (mask[i]) { sx = i % w; sy = (i - sx) / w; break; }
    if (sx < 0) return [];
    function fg(x, y) { return x >= 0 && y >= 0 && x < w && y < h && mask[y * w + x] === 1; }
    var pts = [], cx = sx, cy = sy, dir = 4, guard = 8 * w * h + 16, first = null, second = null;
    do {
      pts.push([cx + 0.5, cy + 0.5]);
      var moved = false;
      for (var k = 1; k <= 8; k++) {
        var idx = (dir + k) % 8, nx = cx + DIRS[idx][0], ny = cy + DIRS[idx][1];
        if (fg(nx, ny)) {
          var prev = (idx + 7) % 8, bx = cx + DIRS[prev][0], by = cy + DIRS[prev][1];
          cx = nx; cy = ny;
          var ddx = bx - cx, ddy = by - cy; dir = 0;
          for (var d = 0; d < 8; d++) if (DIRS[d][0] === ddx && DIRS[d][1] === ddy) { dir = d; break; }
          moved = true; break;
        }
      }
      if (!moved) break;
      if (pts.length === 1) first = [cx, cy]; else if (pts.length === 2) second = [cx, cy];
      if (cx === sx && cy === sy && pts.length > 2 && first && second) break;
      guard--;
    } while (guard > 0);
    return pts;
  }

  function perpDistance(p, a, b) {
    var dx = b[0] - a[0], dy = b[1] - a[1], len = dx * dx + dy * dy;
    if (!len) return Math.hypot(p[0] - a[0], p[1] - a[1]);
    var t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len));
    return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
  }
  function rdp(points, eps) {
    var n = points.length; if (n < 3) return points.slice();
    var keep = new Uint8Array(n), stack = [[0, n - 1]]; keep[0] = keep[n - 1] = 1;
    while (stack.length) {
      var seg = stack.pop(), a = seg[0], b = seg[1], far = -1, best = eps;
      for (var i = a + 1; i < b; i++) { var d = perpDistance(points[i], points[a], points[b]); if (d > best) { best = d; far = i; } }
      if (far > 0) { keep[far] = 1; stack.push([a, far], [far, b]); }
    }
    var out = []; for (var j = 0; j < n; j++) if (keep[j]) out.push(points[j]);
    return out;
  }
  // Polígono cerrado: se parte en dos tramos por el punto más lejano al primero, para no depender de dónde empezó el trazo.
  function simplifyClosed(points, maxVertices, startEps) {
    maxVertices = maxVertices || MAX_VERTICES;
    var pts = points.slice(); if (pts.length > 1 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1]) pts.pop();
    if (pts.length <= maxVertices) return dedupe(pts);
    var far = 0, best = -1; for (var i = 1; i < pts.length; i++) { var d = Math.hypot(pts[i][0] - pts[0][0], pts[i][1] - pts[0][1]); if (d > best) { best = d; far = i; } }
    var half1 = pts.slice(0, far + 1), half2 = pts.slice(far).concat([pts[0]]);
    var eps = startEps || 0.75, out = pts;
    for (var round = 0; round < 40; round++) {
      var a = rdp(half1, eps), b = rdp(half2, eps);
      out = a.slice(0, -1).concat(b.slice(0, -1));
      if (out.length <= maxVertices) break;
      eps *= 1.35;
    }
    return dedupe(out);
  }
  function dedupe(pts) {
    var out = []; for (var i = 0; i < pts.length; i++) { var p = pts[i], q = out[out.length - 1]; if (!q || q[0] !== p[0] || q[1] !== p[1]) out.push(p); }
    return out;
  }
  function polygonArea(pts) { var a = 0; for (var i = 0; i < pts.length; i++) { var p = pts[i], q = pts[(i + 1) % pts.length]; a += p[0] * q[1] - q[0] * p[1]; } return Math.abs(a) / 2; }

  // Píxeles → geometría del contrato (`source-normalized`, [0,1], 4 decimales, sin duplicados ni cierre repetido).
  function toGeometry(pixelPoints, w, h) {
    var pts = dedupe(pixelPoints.map(function (p) { return [round4(clamp01(p[0] / w)), round4(clamp01(p[1] / h))]; }));
    if (pts.length > 1 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1]) pts.pop();
    if (pts.length < 3 || pts.length > MAX_VERTICES || polygonArea(pts) < 0.000001) return null;
    return { kind: 'polygon', coordinateSpace: 'source-normalized', points: pts };
  }
  function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
  function round4(v) { return Math.round(v * 10000) / 10000; }

  // Máscara → contorno simplificado → geometría. `seed` fija la región; devuelve también avisos de dispersión.
  function maskToPolygon(mask, w, h, seed, options) {
    var opts = options || {};
    var picked = componentAt(mask, w, h, seed), region = picked.mask;
    if (!count(region)) return null;
    region = fillHoles(region, w, h);
    if (opts.smooth !== false) { var s = smooth(region, w, h, opts.smoothRadius || 1); if (count(s) > count(region) * 0.5) region = componentAt(s, w, h, seed).mask; }
    var contour = outerContour(region, w, h), simplified = simplifyClosed(contour, MAX_VERTICES);
    var geometry = toGeometry(simplified, w, h);
    return geometry ? { mask: region, pixels: simplified, geometry: geometry, pieces: picked.pieces, area: count(region) } : null;
  }

  // Polígono (píxeles) → máscara (relleno par-impar por líneas de barrido).
  function polygonToMask(pts, w, h) {
    var mask = new Uint8Array(w * h), n = pts.length; if (n < 3) return mask;
    for (var y = 0; y < h; y++) {
      var cy = y + 0.5, xs = [];
      for (var i = 0; i < n; i++) {
        var a = pts[i], b = pts[(i + 1) % n];
        if ((a[1] <= cy && b[1] > cy) || (b[1] <= cy && a[1] > cy)) xs.push(a[0] + (cy - a[1]) * (b[0] - a[0]) / (b[1] - a[1]));
      }
      xs.sort(function (p, q) { return p - q; });
      for (var j = 0; j + 1 < xs.length; j += 2) { var from = Math.max(0, Math.ceil(xs[j] - 0.5)), to = Math.min(w - 1, Math.floor(xs[j + 1] - 0.5)); for (var x = from; x <= to; x++) mask[y * w + x] = 1; }
    }
    return mask;
  }

  /* ── Métricas ─────────────────────────────────────────────────────────────────────────────── */
  // IoU entre dos polígonos (píxeles) rasterizados en una cuadrícula w×h.
  function polygonIoU(a, b, w, h) { return iou(polygonToMask(a, w, h), polygonToMask(b, w, h)); }
  function iou(a, b) { var inter = 0, uni = 0; for (var i = 0; i < a.length; i++) { var x = a[i] ? 1 : 0, y = b[i] ? 1 : 0; inter += x & y; uni += x | y; } return uni ? inter / uni : 0; }
  function dice(a, b) { var inter = 0, sa = 0, sb = 0; for (var i = 0; i < a.length; i++) { var x = a[i] ? 1 : 0, y = b[i] ? 1 : 0; inter += x & y; sa += x; sb += y; } return sa + sb ? 2 * inter / (sa + sb) : 0; }
  // Quita regiones repetidas: recorre de mayor a menor y descarta la que se traslapa (IoU) con otra ya conservada o está casi toda dentro de ella.
  // items: [{mask, area}]. Devuelve los índices conservados, de mayor a menor área.
  function dedupeRegions(items, options) {
    var o = options || {}, maxIou = o.maxIou == null ? 0.5 : o.maxIou, maxContain = o.maxContain == null ? 0.8 : o.maxContain;
    var order = items.map(function (_, i) { return i; }).sort(function (a, b) { return items[b].area - items[a].area; }), kept = [];
    order.forEach(function (i) {
      var dup = kept.some(function (k) { return iou(items[i].mask, items[k].mask) >= maxIou || overlapFraction(items[i].mask, items[k].mask) >= maxContain; });
      if (!dup) kept.push(i);
    });
    return kept;
  }
  // Variante que prefiere las partes: una máscara grande que contiene ≥2 máscaras más pequeñas y distintas (cada una ≥ minPart de su área y
  // juntas ≥ minCover) probablemente abarca varias regiones; se descarta y se conservan las partes. El resto sigue la regla de dedupeRegions.
  // Devuelve { kept: índices, merged: máscaras grandes descartadas, repeated: repetidas descartadas }.
  function dedupeRegionsParts(items, options) {
    var o = options || {}, maxContain = o.maxContain == null ? 0.8 : o.maxContain, minPart = o.minPart == null ? 0.2 : o.minPart, minCover = o.minCover == null ? 0.6 : o.minCover, partIou = o.partIou == null ? 0.3 : o.partIou;
    var merged = {}, mergedCount = 0;
    items.forEach(function (big, b) {
      var parts = [];
      items.forEach(function (small, i) { if (i !== b && small.area <= big.area * 0.75 && small.area >= big.area * minPart && overlapFraction(small.mask, big.mask) >= maxContain) parts.push(i); });
      parts.sort(function (x, y) { return items[y].area - items[x].area; });
      var distinct = []; parts.forEach(function (i) { if (!distinct.some(function (k) { return iou(items[i].mask, items[k].mask) >= partIou; })) distinct.push(i); });
      var cover = distinct.reduce(function (t, i) { return t + items[i].area; }, 0);
      if (distinct.length >= 2 && cover >= big.area * minCover) { merged[b] = true; mergedCount++; }
    });
    var alive = []; items.forEach(function (_, i) { if (!merged[i]) alive.push(i); });
    var kept = dedupeRegions(alive.map(function (i) { return items[i]; }), o).map(function (k) { return alive[k]; });
    return { kept: kept, merged: mergedCount, repeated: alive.length - kept.length };
  }
  function overlapFraction(a, b) { var inter = 0, sa = 0, sb = 0; for (var i = 0; i < a.length; i++) { var x = a[i] ? 1 : 0, y = b[i] ? 1 : 0; inter += x & y; sa += x; sb += y; } var small = Math.min(sa, sb); return small ? inter / small : 0; }
  function consensus(masks) {
    if (!masks || masks.length < 2) return null;
    var total = 0, pairs = 0; for (var i = 0; i < masks.length; i++) for (var j = i + 1; j < masks.length; j++) { total += iou(masks[i], masks[j]); pairs++; }
    return total / pairs;
  }
  function sampleBoundary(pts, maxSamples) {
    var n = pts.length, perimeter = 0, i;
    for (i = 0; i < n; i++) perimeter += Math.hypot(pts[(i + 1) % n][0] - pts[i][0], pts[(i + 1) % n][1] - pts[i][1]);
    var step = Math.max(perimeter / (maxSamples || 400), 0.25), out = [], next = 0;
    for (i = 0; i < n; i++) {
      var a = pts[i], b = pts[(i + 1) % n], len = Math.hypot(b[0] - a[0], b[1] - a[1]), t = next;
      while (t < len) { var f = len ? t / len : 0; out.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]); t += step; }
      next = t - len;
    }
    return out.length ? out : pts.slice();
  }
  function distToPolygon(p, poly) { var best = Infinity, n = poly.length; for (var i = 0; i < n; i++) { var d = perpDistance(p, poly[i], poly[(i + 1) % n]); if (d < best) best = d; } return best; }
  // Distancia de contorno simétrica entre dos polígonos en píxeles: media, percentil 95 y máxima.
  function contourDistance(polyA, polyB) {
    var ds = [];
    sampleBoundary(polyA, 400).forEach(function (p) { ds.push(distToPolygon(p, polyB)); });
    sampleBoundary(polyB, 400).forEach(function (p) { ds.push(distToPolygon(p, polyA)); });
    ds.sort(function (a, b) { return a - b; });
    var mean = ds.reduce(function (s, v) { return s + v; }, 0) / (ds.length || 1);
    return { mean: mean, hd95: ds[Math.min(ds.length - 1, Math.floor(ds.length * 0.95))] || 0, max: ds[ds.length - 1] || 0 };
  }
  function bboxOf(mask, w, h) {
    var x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) if (mask[y * w + x]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
  }
  function centroid(mask, w, h) { var sx = 0, sy = 0, n = 0; for (var i = 0; i < mask.length; i++) if (mask[i]) { sx += i % w; sy += Math.floor(i / w); n++; } return n ? [sx / n, sy / n] : null; }

  /* ── Alertas anatómicas ───────────────────────────────────────────────────────────────────── */
  // `context.siblingWidths`: anchos (px) de las piezas ya aprobadas, para detectar fusiones; `context.kind`: 'tooth' | 'free'.
  function sanityFlags(region, w, h, info, context) {
    var flags = [], ctx = context || {}, box = bboxOf(region, w, h), area = count(region);
    if (!box) return [{ code: 'vacia', message: 'No se obtuvo ninguna zona. Añade un clic dentro de la estructura.' }];
    if (info && info.pieces > 1) flags.push({ code: 'dispersa', message: 'La IA encontró varias zonas separadas; se conservó la más cercana a tu clic.' });
    var fraction = area / (w * h);
    if (fraction < 0.00015) flags.push({ code: 'pequena', message: 'La zona es muy pequeña; revisa que el clic esté dentro de la estructura.' });
    if (fraction > 0.3) flags.push({ code: 'grande', message: 'La zona cubre una parte enorme de la imagen; probablemente no es una sola estructura.' });
    var touches = (box.x === 0) + (box.y === 0) + (box.x + box.w >= w) + (box.y + box.h >= h);
    if (touches) flags.push({ code: 'borde', message: 'La zona llega al borde de la imagen; el contorno puede estar cortado.' });
    if (area / (box.w * box.h) < 0.28) flags.push({ code: 'irregular', message: 'La forma es muy irregular para una sola estructura; revisa el contorno.' });
    if (ctx.kind === 'tooth' && ctx.siblingWidths && ctx.siblingWidths.length >= 3) {
      var sorted = ctx.siblingWidths.slice().sort(function (a, b) { return a - b; }), median = sorted[Math.floor(sorted.length / 2)];
      if (box.w > median * FUSION_RATIO) flags.push({ code: 'fusion', message: 'Es bastante más ancha que las piezas vecinas: posible fusión de dos dientes. Añade un clic negativo en el espacio entre ellos.' });
    }
    return flags;
  }

  /* ── Preprocesado para grises ─────────────────────────────────────────────────────────────── */
  function toGray(rgba) { var n = rgba.length / 4, g = new Uint8Array(n); for (var i = 0; i < n; i++) g[i] = Math.round(0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2]); return g; }
  function boxBlur(gray, w, h, r) {
    var tmp = new Float32Array(w * h), out = new Float32Array(w * h);
    for (var y = 0; y < h; y++) {
      var sum = 0, row = y * w;
      for (var x = -r; x <= r; x++) sum += gray[row + Math.min(w - 1, Math.max(0, x))];
      for (var x2 = 0; x2 < w; x2++) { tmp[row + x2] = sum / (2 * r + 1); sum += gray[row + Math.min(w - 1, x2 + r + 1)] - gray[row + Math.max(0, x2 - r)]; }
    }
    for (var x3 = 0; x3 < w; x3++) {
      var s2 = 0;
      for (var y2 = -r; y2 <= r; y2++) s2 += tmp[Math.min(h - 1, Math.max(0, y2)) * w + x3];
      for (var y3 = 0; y3 < h; y3++) { out[y3 * w + x3] = s2 / (2 * r + 1); s2 += tmp[Math.min(h - 1, y3 + r + 1) * w + x3] - tmp[Math.max(0, y3 - r) * w + x3]; }
    }
    return out;
  }
  var VARIANTS = ['original', 'invertida', 'contraste-local'];
  // Devuelve un Uint8Array en gris con la variante aplicada (el llamador lo pasa a RGBA para el modelo).
  function applyVariant(gray, w, h, kind) {
    var out = new Uint8Array(gray.length), i;
    if (kind === 'invertida') { for (i = 0; i < gray.length; i++) out[i] = 255 - gray[i]; return out; }
    if (kind === 'contraste-local') {
      var blur = boxBlur(gray, w, h, Math.max(8, Math.round(Math.min(w, h) / 40)));
      for (i = 0; i < gray.length; i++) { var v = 128 + 2.2 * (gray[i] - blur[i]); out[i] = Math.max(0, Math.min(255, Math.round(0.35 * gray[i] + 0.65 * v))); }
      return out;
    }
    out.set(gray); return out;
  }
  function grayToRgba(gray) { var out = new Uint8ClampedArray(gray.length * 4); for (var i = 0; i < gray.length; i++) { out[i * 4] = out[i * 4 + 1] = out[i * 4 + 2] = gray[i]; out[i * 4 + 3] = 255; } return out; }

  /* ── «Acercar»: segmentar un recorte alrededor de la indicación ──────────────────────────── */
  function cropWindow(promptPixels, w, h, options) {
    var opts = options || {}, xs = promptPixels.map(function (p) { return p[0]; }), ys = promptPixels.map(function (p) { return p[1]; });
    var x0 = Math.min.apply(null, xs), x1 = Math.max.apply(null, xs), y0 = Math.min.apply(null, ys), y1 = Math.max.apply(null, ys);
    var minSide = opts.minSide || Math.max(240, Math.round(Math.min(w, h) * 0.25));
    var side = Math.min(Math.min(w, h), Math.max(minSide, Math.round(Math.max(x1 - x0, y1 - y0) * (opts.factor || 2.2))));
    var cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    var x = Math.round(Math.max(0, Math.min(w - side, cx - side / 2))), y = Math.round(Math.max(0, Math.min(h - side, cy - side / 2)));
    return { x: x, y: y, w: side, h: side };
  }
  function pasteMask(small, rect, w, h) {
    var out = new Uint8Array(w * h);
    for (var y = 0; y < rect.h; y++) for (var x = 0; x < rect.w; x++) if (small[y * rect.w + x]) out[(rect.y + y) * w + rect.x + x] = 1;
    return out;
  }

  /* ── Barrido de piezas y medidas relativas ───────────────────────────────────────────────── */
  // Orden de lectura de una panorámica: superior derecha→izquierda del paciente (18→11, 21→28) y luego inferior (38→31, 41→48).
  function fdiSequence(deciduous) {
    var out = [];
    if (deciduous) { [55, 54, 53, 52, 51, 61, 62, 63, 64, 65, 75, 74, 73, 72, 71, 81, 82, 83, 84, 85].forEach(function (n) { out.push(String(n)); }); return out; }
    for (var a = 8; a >= 1; a--) out.push('1' + a);
    for (var b = 1; b <= 8; b++) out.push('2' + b);
    for (var c = 8; c >= 1; c--) out.push('3' + c);
    for (var d = 1; d <= 8; d++) out.push('4' + d);
    return out;
  }
  function isFdi(code) { return /^(?:[1-4][1-8]|[5-8][1-5])$/.test(String(code)); }
  // Pérdida ósea relativa: proyección de la cresta sobre el eje unión cemento-esmalte → ápice (sin escala: es una proporción).
  function boneLossRatio(cej, crest, apex) {
    var ax = apex[0] - cej[0], ay = apex[1] - cej[1], len2 = ax * ax + ay * ay;
    if (!len2) return null;
    var t = ((crest[0] - cej[0]) * ax + (crest[1] - cej[1]) * ay) / len2;
    return { percent: Math.max(0, Math.min(150, t * 100)), rootLengthPx: Math.sqrt(len2), clamped: t < 0 || t > 1.5 };
  }

  // Los SAM de Transformers.js sólo reciben puntos: una caja se aproxima con puntos positivos dentro (centro y dos tercios del eje largo)
  // y negativos justo fuera de cada lado. Es una aproximación y así se declara en los resultados.
  function boxToPrompts(box, w, h) {
    var cx = box.x + box.w / 2, cy = box.y + box.h / 2, along = box.w >= box.h, off = Math.max(4, Math.round(Math.min(box.w, box.h) * 0.12));
    var positives = [[cx, cy]];
    positives.push(along ? [box.x + box.w * 0.25, cy] : [cx, box.y + box.h * 0.25], along ? [box.x + box.w * 0.75, cy] : [cx, box.y + box.h * 0.75]);
    var negatives = [[cx, box.y - off], [cx, box.y + box.h + off], [box.x - off, cy], [box.x + box.w + off, cy]]
      .filter(function (p) { return p[0] >= 0 && p[1] >= 0 && p[0] < w && p[1] < h; });
    return { positives: positives, negatives: negatives };
  }

  /* ── Motor de práctica (crecimiento de región): NO es IA ─────────────────────────────────── */
  // gray: Uint8Array w*h. prompts: {positives:[[x,y]], negatives:[[x,y]], box:{x,y,w,h}|null} en píxeles de ESA imagen.
  function practiceSegment(gray, w, h, prompts) {
    var pos = prompts.positives || [], neg = prompts.negatives || [], box = prompts.box || null;
    var seeds = pos.length ? pos : box ? [[box.x + box.w / 2, box.y + box.h / 2]] : [];
    var mask = new Uint8Array(w * h); if (!seeds.length) return mask;
    var region = box ? { x0: Math.max(0, Math.floor(box.x)), y0: Math.max(0, Math.floor(box.y)), x1: Math.min(w - 1, Math.ceil(box.x + box.w)), y1: Math.min(h - 1, Math.ceil(box.y + box.h)) } : { x0: 0, y0: 0, x1: w - 1, y1: h - 1 };
    var blocked = new Uint8Array(w * h), nr = Math.max(6, Math.round(Math.min(w, h) * 0.012));
    neg.forEach(function (p) { for (var dy = -nr; dy <= nr; dy++) for (var dx = -nr; dx <= nr; dx++) { var x = Math.round(p[0]) + dx, y = Math.round(p[1]) + dy; if (x >= 0 && y >= 0 && x < w && y < h && dx * dx + dy * dy <= nr * nr) blocked[y * w + x] = 1; } });
    var maxRadius = box ? Infinity : Math.max(60, Math.round(Math.min(w, h) * 0.35));
    seeds.forEach(function (seed) {
      var sx = Math.max(0, Math.min(w - 1, Math.round(seed[0]))), sy = Math.max(0, Math.min(h - 1, Math.round(seed[1])));
      var sum = 0, sum2 = 0, n = 0;
      for (var dy = -5; dy <= 5; dy++) for (var dx = -5; dx <= 5; dx++) { var x = sx + dx, y = sy + dy; if (x < 0 || y < 0 || x >= w || y >= h) continue; var v = gray[y * w + x]; sum += v; sum2 += v * v; n++; }
      var mean = sum / n, sd = Math.sqrt(Math.max(0, sum2 / n - mean * mean)), tol = Math.max(16, 1.8 * sd);
      var queue = new Int32Array(w * h), head = 0, tail = 0, start = sy * w + sx;
      if (blocked[start]) return; mask[start] = 1; queue[tail++] = start;
      while (head < tail) {
        var p = queue[head++], px = p % w, py = (p - px) / w, nbrs = [[px - 1, py], [px + 1, py], [px, py - 1], [px, py + 1]];
        for (var k = 0; k < 4; k++) {
          var nx = nbrs[k][0], ny = nbrs[k][1]; if (nx < region.x0 || ny < region.y0 || nx > region.x1 || ny > region.y1) continue;
          var q = ny * w + nx; if (mask[q] || blocked[q]) continue;
          if (Math.abs(gray[q] - mean) > tol) continue;
          if ((nx - sx) * (nx - sx) + (ny - sy) * (ny - sy) > maxRadius * maxRadius) continue;
          mask[q] = 1; queue[tail++] = q;
        }
      }
    });
    return mask;
  }

  return {
    MAX_VERTICES: MAX_VERTICES, OVERLAP_LIMIT: OVERLAP_LIMIT, FUSION_RATIO: FUSION_RATIO, VARIANTS: VARIANTS,
    count: count, components: components, componentAt: componentAt, fillHoles: fillHoles, smooth: smooth, dilate: dilate, erode: erode,
    outerContour: outerContour, simplifyClosed: simplifyClosed, polygonArea: polygonArea, toGeometry: toGeometry, maskToPolygon: maskToPolygon, polygonToMask: polygonToMask,
    iou: iou, polygonIoU: polygonIoU, dedupeRegions: dedupeRegions, dedupeRegionsParts: dedupeRegionsParts, dice: dice, overlapFraction: overlapFraction, consensus: consensus, contourDistance: contourDistance, bboxOf: bboxOf, centroid: centroid, sanityFlags: sanityFlags,
    toGray: toGray, boxBlur: boxBlur, applyVariant: applyVariant, grayToRgba: grayToRgba, cropWindow: cropWindow, pasteMask: pasteMask,
    boxToPrompts: boxToPrompts, fdiSequence: fdiSequence, isFdi: isFdi, boneLossRatio: boneLossRatio, practiceSegment: practiceSegment
  };
});
