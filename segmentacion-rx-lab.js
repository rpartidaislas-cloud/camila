/* SMYL · Laboratorio de segmentación en radiografías · página.
 * Sin red (salvo el modelo), sin almacenamiento local: la imagen vive en memoria y se borra al cerrar o con «Borrar sesión».
 * Todo contorno es una PROPUESTA hasta que el profesional lo aprueba; la numeración FDI la pone la persona, nunca la IA. */
(function () {
  'use strict';
  var C = window.SmylRxLabCore;
  var $ = function (id) { return document.getElementById(id); };
  var PALETTE = ['#38bdf8', '#34d399', '#fbbf24', '#f472b6', '#a78bfa', '#fb923c', '#2dd4bf', '#f87171'];
  var MAX_SIDE = 4096, MAX_FILE = 40 * 1024 * 1024, WORK_SIDE = 1024, MAX_ENCODED = 8;
  var TOOL_HELP = {
    move: 'Arrastra para mover; rueda o pellizco para acercar. También: Espacio + arrastrar.',
    click: 'Haz clic dentro de la estructura. Clic derecho o Mayús + clic para excluir lo que sobre. Añade clics hasta que el contorno sea correcto y aprueba con Enter.',
    box: 'Arrastra una caja alrededor de la estructura. Con SAM la caja se aproxima con puntos. Puedes añadir clics para afinar.',
    sweep: 'Un clic dentro de cada pieza, en el orden indicado. La numeración la pones tú, no la IA. Las piezas ya aprobadas se excluyen solas.',
    reference: 'Elige un contorno de la lista y dibuja tu referencia a mano: un clic por vértice; Enter o doble clic para cerrar. Se calculan Dice, IoU y distancia de contorno.',
    ratio: 'Tres clics: unión cemento-esmalte, cresta ósea y ápice. El resultado es una proporción de la longitud radicular, sin escala calibrada.'
  };
  var els = {
    stage: $('stage'), canvas: $('canvas'), empty: $('empty'), status: $('status'), coords: $('coords'), file: $('file'), study: $('study'), info: $('image-info'),
    engine: $('engine'), model: $('model'), modelBox: $('model-box'), practiceNote: $('practice-note'), loadModel: $('load-model'), modelBar: $('model-bar'), modelNote: $('model-note'),
    variant: $('variant'), optZoom: $('opt-zoom'), optConsensus: $('opt-consensus'), toolHelp: $('tool-help'), sweepBox: $('sweep-box'), sweepTarget: $('sweep-target'), sweepProgress: $('sweep-progress'),
    sweepDeciduous: $('sweep-deciduous'), sweepPrev: $('sweep-prev'), sweepSkip: $('sweep-skip'), label: $('label'), labelBox: $('label-box'), flags: $('flags'), approve: $('approve'), undo: $('undo'),
    discard: $('discard'), exclude: $('exclude'), results: $('results'), resultsEmpty: $('results-empty'), metrics: $('metrics'), measures: $('measures'), del: $('delete'),
    exportJson: $('export-json'), exportCsv: $('export-csv'), exportOverlay: $('export-overlay'), exportLabels: $('export-labels'), clear: $('clear-session')
  };
  var ctx = els.canvas.getContext('2d');

  var state = {
    image: null, tool: 'click', view: { s: 1, tx: 0, ty: 0 }, invert: false,
    engine: 'sam', modelReady: false, modelId: null, loadingModel: false,
    clicks: [], box: null, proposal: null, seq: 0, busy: false,
    results: [], selectedId: null, measures: [], nextId: 1,
    sweep: { sequence: [], index: 0 }, refPoints: [], ratioPoints: [], variants: new Map(), encoded: new Map(), spaceDown: false
  };

  /* ── Mensajes ─────────────────────────────────────────────────────────────────────────────── */
  function say(text, tone) { els.status.textContent = text; els.status.dataset.tone = tone || ''; }
  function percent(n, digits) { var d = digits == null ? 1 : digits, k = Math.pow(10, d); return (Math.round(n * k) / k).toString().replace('.', ','); }

  /* ── Motor SAM en un worker ───────────────────────────────────────────────────────────────── */
  var worker = null, pending = new Map(), requestCounter = 0, files = new Map();
  function getWorker() {
    if (worker) return worker;
    worker = new Worker('segmentacion-rx-worker.js', { type: 'module' });
    worker.onmessage = function (event) {
      var m = event.data || {};
      if (m.type === 'progress') return modelProgress(m.data);
      var wait = pending.get(m.requestId); if (!wait) return;
      pending.delete(m.requestId);
      if (m.type === 'error') wait.reject(new Error((m.data && m.data.message) || 'Error del modelo.')); else wait.resolve(m.data || {});
    };
    worker.onerror = function () { pending.forEach(function (w) { w.reject(new Error('No se pudo iniciar el modelo en este navegador.')); }); pending.clear(); };
    return worker;
  }
  function call(type, payload, transfer) {
    return new Promise(function (resolve, reject) {
      var id = ++requestCounter; pending.set(id, { resolve: resolve, reject: reject });
      getWorker().postMessage(Object.assign({ type: type, requestId: id }, payload || {}), transfer || []);
    });
  }
  function modelProgress(data) {
    if (!data || !data.file) return;
    if (data.status === 'progress' || data.status === 'done') files.set(data.file, { loaded: data.loaded || 0, total: data.total || data.loaded || 0 });
    var loaded = 0, total = 0; files.forEach(function (f) { loaded += f.loaded; total += f.total; });
    if (total) { els.modelBar.style.width = Math.min(100, Math.round(loaded / total * 100)) + '%'; els.modelNote.textContent = 'Descargando el modelo: ' + Math.round(loaded / 1048576) + ' de ' + Math.round(total / 1048576) + ' MB.'; }
  }
  async function loadModel() {
    if (state.loadingModel) return;
    state.loadingModel = true; state.modelReady = false; files.clear(); els.modelBar.style.width = '0'; syncUI(); say('Cargando el modelo…');
    try {
      var result = await call('load', { modelId: els.model.value });
      state.modelReady = true; state.modelId = result.model || els.model.value; state.encoded.clear(); els.modelBar.style.width = '100%';
      els.modelNote.textContent = 'Modelo listo: ' + state.modelId + '. La imagen no se envía a ningún servidor.'; say('Modelo listo.', 'ok');
    } catch (error) { els.modelBar.style.width = '0'; els.modelNote.textContent = 'No se pudo cargar el modelo (' + error.message + '). Revisa la conexión; mientras tanto puedes usar el motor de práctica.'; say('No se pudo cargar el modelo.', 'error'); }
    finally { state.loadingModel = false; syncUI(); }
  }

  /* ── Imagen ───────────────────────────────────────────────────────────────────────────────── */
  async function sha256(buffer) { var digest = await crypto.subtle.digest('SHA-256', buffer); return Array.prototype.map.call(new Uint8Array(digest), function (b) { return b.toString(16).padStart(2, '0'); }).join(''); }
  async function loadFile(file) {
    if (!file) return;
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) { say('Usa una imagen JPG, PNG o WebP. DICOM aún no está disponible.', 'error'); return; }
    if (file.size > MAX_FILE) { say('El archivo pesa más de 40 MB.', 'error'); return; }
    say('Preparando la imagen…');
    try {
      var buffer = await file.arrayBuffer(), hash = await sha256(buffer);
      var bitmap = await createImageBitmap(new Blob([buffer], { type: file.type }));
      var w = bitmap.width, h = bitmap.height, factor = Math.min(1, MAX_SIDE / Math.max(w, h)), tw = Math.max(1, Math.round(w * factor)), th = Math.max(1, Math.round(h * factor));
      var base = document.createElement('canvas'); base.width = tw; base.height = th;
      var bctx = base.getContext('2d', { willReadFrequently: true }); bctx.drawImage(bitmap, 0, 0, tw, th);
      var data = bctx.getImageData(0, 0, tw, th);
      resetSession(true);
      state.image = { w: tw, h: th, originalW: w, originalH: h, gray: C.toGray(data.data), base: base, sha256: hash, ws: Math.min(1, WORK_SIDE / Math.max(tw, th)) };
      els.empty.hidden = true; fitView();
      els.info.textContent = tw + ' × ' + th + ' px' + (factor < 1 ? ' (reducida desde ' + w + ' × ' + h + ' para trabajar)' : '') + '.';
      say('Imagen lista. Elige una herramienta y señala la estructura.', 'ok');
    } catch (error) { say('No se pudo abrir la imagen.', 'error'); }
    syncUI(); render();
  }
  function variantGray(kind) {
    var img = state.image, key = kind || 'original';
    if (!state.variants.has(key)) state.variants.set(key, C.applyVariant(img.gray, img.w, img.h, key));
    return state.variants.get(key);
  }
  function cropGray(gray, width, rect) { var out = new Uint8Array(rect.w * rect.h); for (var y = 0; y < rect.h; y++) out.set(gray.subarray((rect.y + y) * width + rect.x, (rect.y + y) * width + rect.x + rect.w), y * rect.w); return out; }

  /* ── Segmentación ─────────────────────────────────────────────────────────────────────────── */
  async function ensureEncoded(key, gray, w, h) {
    if (!state.encoded.has(key)) {
      var rgba = C.grayToRgba(gray);
      state.encoded.set(key, call('encode', { key: key, width: w, height: h, rgba: rgba.buffer }, [rgba.buffer]));
      while (state.encoded.size > MAX_ENCODED) { var oldest = state.encoded.keys().next().value; state.encoded.delete(oldest); call('drop', { key: oldest }).catch(function () {}); }
      state.encoded.get(key).catch(function () { state.encoded.delete(key); });
    }
    return state.encoded.get(key);
  }
  async function runEngine(variant, positives, negatives, box) {
    var img = state.image, gray = variantGray(variant), w = img.w, h = img.h, rect = null, pos = positives, neg = negatives, bx = box;
    if (els.optZoom.checked) {
      var pts = positives.concat(box ? [[box.x, box.y], [box.x + box.w, box.y + box.h]] : []);
      rect = C.cropWindow(pts, img.w, img.h); gray = cropGray(gray, img.w, rect); w = rect.w; h = rect.h;
      var shift = function (p) { return [p[0] - rect.x, p[1] - rect.y]; };
      pos = positives.map(shift); neg = negatives.map(shift).filter(function (p) { return p[0] >= 0 && p[1] >= 0 && p[0] < w && p[1] < h; });
      bx = box ? { x: box.x - rect.x, y: box.y - rect.y, w: box.w, h: box.h } : null;
    }
    var started = performance.now(), mask, info = {};
    if (state.engine === 'practica') mask = C.practiceSegment(gray, w, h, { positives: pos, negatives: neg, box: bx });
    else {
      var key = variant + '|' + (rect ? rect.x + ',' + rect.y + ',' + rect.w : 'completa');
      await ensureEncoded(key, gray, w, h);
      var result = await call('decode', { key: key, positives: pos, negatives: neg });
      mask = new Uint8Array(result.mask); info = { scores: result.scores, own: result.own, foreign: result.foreign };
    }
    if (rect) mask = C.pasteMask(mask, rect, img.w, img.h);
    return { mask: mask, ms: performance.now() - started, info: info, rect: rect };
  }
  function approvedTeeth() { return state.results.filter(function (r) { return r.kind === 'tooth' && r.state === 'aprobada' && r.pixels; }); }
  function autoNegatives() {
    if (state.tool !== 'sweep') return [];
    return approvedTeeth().map(function (r) { return r.center; });
  }
  async function propose() {
    var img = state.image; if (!img) return;
    var positives = state.clicks.filter(function (c) { return c.label === 1; }).map(function (c) { return c.p; }), negatives = state.clicks.filter(function (c) { return c.label === 0; }).map(function (c) { return c.p; });
    var box = state.box, mode = box ? 'caja' : state.tool === 'sweep' ? 'barrido' : 'clic';
    if (box && state.engine === 'sam') { var generated = C.boxToPrompts(box, img.w, img.h); positives = positives.concat(generated.positives); negatives = negatives.concat(generated.negatives); }
    else if (box) positives = positives.concat(C.boxToPrompts(box, img.w, img.h).positives);
    negatives = negatives.concat(autoNegatives());
    if (!positives.length) { state.proposal = null; syncUI(); render(); return; }
    if (state.engine === 'sam' && !state.modelReady) { say('Carga primero el modelo o cambia al motor de práctica.', 'warn'); return; }
    var mine = ++state.seq; state.busy = true; syncUI(); say('Calculando el contorno…');
    try {
      var variants = els.optConsensus.checked ? C.VARIANTS.slice() : [els.variant.value];
      var runs = [], total = 0;
      for (var i = 0; i < variants.length; i++) { runs.push(await runEngine(variants[i], positives, negatives, box)); if (mine !== state.seq) return; total += runs[i].ms; }
      var seed = positives[0], primary = runs[0];
      var polygon = C.maskToPolygon(primary.mask, img.w, img.h, seed);
      if (!polygon) { state.proposal = { empty: true, flags: [{ code: 'vacia', message: 'No se obtuvo ningún contorno. Añade un clic dentro de la estructura o cambia la preparación de la imagen.' }], mode: mode }; say('Sin contorno.', 'warn'); }
      else {
        var flags = C.sanityFlags(polygon.mask, img.w, img.h, { pieces: polygon.pieces }, { kind: state.tool === 'sweep' ? 'tooth' : 'free', siblingWidths: approvedTeeth().map(function (r) { return r.bbox.w; }) });
        var agreement = null;
        if (runs.length > 1) {
          agreement = C.consensus(runs.map(function (run) { return C.componentAt(run.mask, img.w, img.h, seed).mask; }));
          if (agreement < 0.8) flags.push({ code: 'inconsistente', message: 'Las variantes de la imagen no coinciden (acuerdo ' + percent(agreement * 100, 0) + ' %): el contorno es poco fiable.' });
        }
        if (primary.info.own != null && primary.info.own < positives.length) flags.push({ code: 'sin-clic', message: 'El contorno no incluye todos tus clics positivos. Añade más indicaciones.' });
        if (primary.info.foreign) flags.push({ code: 'incluye-exclusion', message: 'El contorno incluye una zona que marcaste para excluir.' });
        state.proposal = { pixels: polygon.pixels, geometry: polygon.geometry, flags: flags, agreement: agreement, ms: total, mode: mode, pieces: polygon.pieces, scores: primary.info.scores || null, cropped: !!primary.rect,
          prompts: { positives: state.clicks.filter(function (c) { return c.label === 1; }).map(function (c) { return c.p; }), negatives: state.clicks.filter(function (c) { return c.label === 0; }).map(function (c) { return c.p; }), box: box } };
        say('Propuesta lista (' + Math.round(total) + ' ms). Revísala y aprueba con Enter, o añade clics para afinar.', 'ok');
      }
    } catch (error) { state.proposal = null; say('No se pudo segmentar: ' + error.message, 'error'); }
    finally { if (mine === state.seq) state.busy = false; syncUI(); render(); }
  }

  /* ── Aprobar, resultados y medidas ───────────────────────────────────────────────────────── */
  function lowMask(pixels) { var img = state.image, ws = img.ws, lw = Math.max(1, Math.round(img.w * ws)), lh = Math.max(1, Math.round(img.h * ws)); return { mask: C.polygonToMask(pixels.map(function (p) { return [p[0] * ws, p[1] * ws]; }), lw, lh), w: lw, h: lh }; }
  function approve() {
    var p = state.proposal, img = state.image; if (!p || p.empty || !p.pixels || state.busy) return;
    var tooth = state.tool === 'sweep', label = tooth ? state.sweep.sequence[state.sweep.index] : (els.label.value.trim() || 'estructura ' + state.nextId);
    if (!label) { say('Barrido completo.', 'ok'); return; }
    var low = lowMask(p.pixels);
    if (tooth) {
      var hits = approvedTeeth().map(function (r) { return { r: r, f: C.overlapFraction(low.mask, r.low.mask) }; }).filter(function (x) { return x.f > C.OVERLAP_LIMIT; });
      if (hits.length) { say('Traslapa ' + percent(hits[0].f * 100, 0) + ' % con la pieza ' + hits[0].r.label + '. Añade un clic negativo entre ambas antes de aprobar.', 'error'); return; }
    }
    var xs = p.pixels.map(function (q) { return q[0]; }), ys = p.pixels.map(function (q) { return q[1]; });
    var bbox = { x: Math.min.apply(null, xs), y: Math.min.apply(null, ys), w: Math.max.apply(null, xs) - Math.min.apply(null, xs), h: Math.max.apply(null, ys) - Math.min.apply(null, ys) };
    var area = C.polygonArea(p.pixels), center = [bbox.x + bbox.w / 2, bbox.y + bbox.h / 2];
    var result = { id: state.nextId++, label: label, kind: tooth ? 'tooth' : 'free', state: 'aprobada', mode: p.mode, pixels: p.pixels, geometry: p.geometry, bbox: bbox, center: center, low: low,
      areaPx: area, areaPct: area / (img.w * img.h) * 100, vertices: p.pixels.length, agreement: p.agreement, ms: p.ms, flags: p.flags.map(function (f) { return f.code; }), prompts: p.prompts, cropped: p.cropped, reference: null, approvedAt: new Date().toISOString(), source: p.source || 'local' };
    state.results.push(result); state.selectedId = result.id;
    clearCurrent(); els.label.value = '';
    if (tooth) advanceSweep(1);
    say('Contorno «' + label + '» aprobado.', 'ok'); syncUI(); if (state.remote && state.remote.candidates.length) remoteRecompare(); render();
  }
  function clearCurrent() { state.seq++; state.clicks = []; state.box = null; state.proposal = null; state.busy = false; }
  function discard() { clearCurrent(); say('Propuesta descartada.'); syncUI(); render(); }
  function undo() {
    if (state.clicks.length) { state.clicks.pop(); } else if (state.box) { state.box = null; } else if (state.tool === 'reference' && state.refPoints.length) { state.refPoints.pop(); render(); return; } else if (state.tool === 'ratio' && state.ratioPoints.length) { state.ratioPoints.pop(); render(); return; } else return;
    if (!state.clicks.length && !state.box) { state.proposal = null; state.seq++; syncUI(); render(); } else propose();
  }
  function removeResult(id) {
    var index = state.results.findIndex(function (r) { return r.id === id; }); if (index < 0) return;
    var gone = state.results.splice(index, 1)[0]; if (state.selectedId === id) state.selectedId = null;
    if (gone.kind === 'tooth') { var at = state.sweep.sequence.indexOf(gone.label); if (at >= 0 && at < state.sweep.index) state.sweep.index = at; }
    syncUI(); if (state.remote && state.remote.candidates.length) remoteRecompare(); render();
  }
  function doneTeeth() { return new Set(state.results.filter(function (r) { return r.kind === 'tooth'; }).map(function (r) { return r.label; })); }
  // Pasa a la siguiente pieza sin resultado (aprobado u omitido). Con step = 0 sólo salta las que ya tienen resultado.
  function advanceSweep(step) {
    var seq = state.sweep.sequence, done = doneTeeth(), i = state.sweep.index + (step > 0 ? step : 0);
    while (i < seq.length && done.has(seq[i])) i++;
    state.sweep.index = Math.min(i, seq.length);
  }
  function sweepReset() { state.sweep.sequence = C.fdiSequence(els.sweepDeciduous.checked); state.sweep.index = 0; advanceSweep(0); }
  function skipTooth() {
    var label = state.sweep.sequence[state.sweep.index]; if (!label) return;
    clearCurrent();
    state.results.push({ id: state.nextId++, label: label, kind: 'tooth', state: 'no_evaluable', mode: 'barrido', pixels: null, geometry: null, flags: [], approvedAt: new Date().toISOString() });
    advanceSweep(1); say('Pieza ' + label + ' registrada como no evaluable (no como ausente).'); syncUI(); render();
  }
  function prevTooth() {
    if (state.sweep.index <= 0) return; clearCurrent(); state.sweep.index -= 1;
    var label = state.sweep.sequence[state.sweep.index], found = state.results.find(function (r) { return r.kind === 'tooth' && r.label === label; });
    if (found) { removeResult(found.id); say('Se quitó el resultado de la pieza ' + label + ' para rehacerlo.'); }
    syncUI(); render();
  }
  function addRatioPoint(point) {
    state.ratioPoints.push(point);
    if (state.ratioPoints.length === 3) {
      var r = C.boneLossRatio(state.ratioPoints[0], state.ratioPoints[1], state.ratioPoints[2]);
      if (r) { state.measures.push({ type: 'proporcion-perdida-osea', percent: r.percent, clamped: r.clamped, points: state.ratioPoints.slice() }); say('Pérdida ósea relativa: ' + percent(r.percent, 0) + ' % de la longitud radicular (sin escala calibrada).', 'ok'); }
      state.ratioPoints = [];
    } else say(['Marca la unión cemento-esmalte.', 'Marca la cresta ósea.', 'Marca el ápice.'][state.ratioPoints.length]);
    syncUI(); render();
  }
  function closeReference() {
    var selected = state.results.find(function (r) { return r.id === state.selectedId; });
    if (!selected || !selected.pixels) { say('Primero selecciona un contorno aprobado en la lista.', 'warn'); return; }
    if (state.refPoints.length < 3) { say('La referencia necesita al menos 3 vértices.', 'warn'); return; }
    var img = state.image, ref = state.refPoints.slice(), refLow = lowMask(ref);
    var diagonal = Math.hypot(img.w, img.h), distance = C.contourDistance(selected.pixels, ref);
    selected.reference = { dice: C.dice(selected.low.mask, refLow.mask), iou: C.iou(selected.low.mask, refLow.mask), hd95Px: distance.hd95, meanPx: distance.mean, hd95PctDiagonal: distance.hd95 / diagonal * 100, pixels: ref };
    state.refPoints = []; say('Referencia calculada: Dice ' + percent(selected.reference.dice, 3) + ' · IoU ' + percent(selected.reference.iou, 3) + '.', 'ok'); syncUI(); render();
  }

  /* ── Exportaciones ────────────────────────────────────────────────────────────────────────── */
  function norm(p) { return [Math.round(p[0] / state.image.w * 10000) / 10000, Math.round(p[1] / state.image.h * 10000) / 10000]; }
  function buildExport() {
    var img = state.image;
    return {
      schema: 'smyl-rx-lab/1', createdAt: new Date().toISOString(),
      notice: 'Herramienta de prueba. Contornos propuestos por software y revisados por un profesional; no constituyen diagnóstico.',
      tool: { engine: state.engine, model: state.engine === 'sam' ? state.modelId : 'practica-crecimiento-de-region', library: state.engine === 'sam' ? '@xenova/transformers 2.14.0' : null, boxMode: 'aproximada-con-puntos', preparation: els.variant.value, zoomCrop: els.optZoom.checked, consensus: els.optConsensus.checked, metricsResolution: 'hasta ' + WORK_SIDE + ' px por el lado largo' },
      image: { width: img.w, height: img.h, originalWidth: img.originalW, originalHeight: img.originalH, sha256: img.sha256, studyType: els.study.value },
      contours: state.results.map(function (r) {
        return { id: r.id, label: r.label, kind: r.kind, state: r.state, mode: r.mode, source: r.source || 'local', geometry: r.geometry, approvedAt: r.approvedAt,
          metrics: r.pixels ? { areaPct: Math.round(r.areaPct * 1000) / 1000, areaPx: Math.round(r.areaPx), vertices: r.vertices, consensusIoU: r.agreement == null ? null : Math.round(r.agreement * 1000) / 1000, elapsedMs: Math.round(r.ms), flags: r.flags } : null,
          prompts: r.prompts ? { positives: r.prompts.positives.map(norm), negatives: r.prompts.negatives.map(norm), box: r.prompts.box ? { x: norm([r.prompts.box.x, r.prompts.box.y])[0], y: norm([r.prompts.box.x, r.prompts.box.y])[1], w: Math.round(r.prompts.box.w / img.w * 10000) / 10000, h: Math.round(r.prompts.box.h / img.h * 10000) / 10000 } : null } : null,
          reference: r.reference ? { dice: Math.round(r.reference.dice * 1000) / 1000, iou: Math.round(r.reference.iou * 1000) / 1000, hd95Px: Math.round(r.reference.hd95Px * 10) / 10, meanPx: Math.round(r.reference.meanPx * 10) / 10, hd95PctDiagonal: Math.round(r.reference.hd95PctDiagonal * 1000) / 1000, geometry: C.toGeometry(r.reference.pixels, img.w, img.h) } : null };
      }),
      remote: state.remote && state.remote.sent ? { used: true, info: state.remote.info, filtered: state.remote.dropped || null, candidates: state.remote.candidates.map(function (c) { return { n: c.n, areaPct: Math.round(c.areaPct * 1000) / 1000, vertices: c.vertices, iouWithApproved: c.best.iou == null ? null : Math.round(c.best.iou * 1000) / 1000, comparedWith: c.best.label, geometry: c.geometry }; }), note: 'La imagen reducida se envió a un servicio externo; el proveedor la retiene un tiempo limitado.' } : { used: false },
      measures: state.measures.map(function (m) { return { type: m.type, percent: Math.round(m.percent * 10) / 10, clamped: m.clamped, points: { cej: norm(m.points[0]), crest: norm(m.points[1]), apex: norm(m.points[2]) }, note: 'Medida del profesional asistida; proporción sin escala calibrada.' }; })
    };
  }
  function csvCell(v) { var s = v == null ? '' : String(v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }
  function buildCsv() {
    var head = ['id', 'etiqueta', 'estado', 'modo', 'area_pct', 'vertices', 'consenso_iou', 'ms', 'alertas', 'dice_ref', 'iou_ref', 'hd95_px_ref', 'hd95_pct_diagonal_ref', 'origen'];
    var rows = state.results.map(function (r) { return [r.id, r.label, r.state, r.mode, r.pixels ? Math.round(r.areaPct * 1000) / 1000 : '', r.vertices || '', r.agreement == null ? '' : Math.round(r.agreement * 1000) / 1000, r.ms ? Math.round(r.ms) : '', (r.flags || []).join('|'), r.reference ? Math.round(r.reference.dice * 1000) / 1000 : '', r.reference ? Math.round(r.reference.iou * 1000) / 1000 : '', r.reference ? Math.round(r.reference.hd95Px * 10) / 10 : '', r.reference ? Math.round(r.reference.hd95PctDiagonal * 1000) / 1000 : '', r.source || 'local']; });
    return [head].concat(rows).map(function (row) { return row.map(csvCell).join(','); }).join('\n');
  }
  function download(name, blob) { var a = document.createElement('a'), url = URL.createObjectURL(blob); a.href = url; a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(url); }, 1000); }
  function stamp() { return new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14); }
  function drawPath(c, pixels) { c.beginPath(); pixels.forEach(function (p, i) { if (i) c.lineTo(p[0], p[1]); else c.moveTo(p[0], p[1]); }); c.closePath(); }
  function exportImage(withBase) {
    var img = state.image, out = document.createElement('canvas'); out.width = img.w; out.height = img.h; var c = out.getContext('2d');
    c.fillStyle = '#000'; c.fillRect(0, 0, img.w, img.h); if (withBase) c.drawImage(img.base, 0, 0);
    var lw = Math.max(2, Math.round(Math.max(img.w, img.h) / 700));
    state.results.forEach(function (r, i) {
      if (!r.pixels) return; var color = PALETTE[i % PALETTE.length]; drawPath(c, r.pixels);
      c.globalAlpha = withBase ? 0.18 : 1; c.fillStyle = color; c.fill(); c.globalAlpha = 1;
      if (withBase) { c.lineWidth = lw; c.strokeStyle = color; c.stroke(); c.fillStyle = '#fff'; c.font = '600 ' + Math.max(14, lw * 6) + 'px sans-serif'; c.textAlign = 'center'; c.fillText(r.label, r.center[0], r.center[1]); }
    });
    return new Promise(function (resolve) { out.toBlob(resolve, 'image/png'); });
  }

  /* ── Dibujo ───────────────────────────────────────────────────────────────────────────────── */
  function resizeCanvas() {
    var rect = els.stage.getBoundingClientRect(), dpr = window.devicePixelRatio || 1, w = Math.max(1, Math.round(rect.width * dpr)), h = Math.max(1, Math.round(rect.height * dpr));
    if (els.canvas.width !== w || els.canvas.height !== h) { els.canvas.width = w; els.canvas.height = h; }
    return { rect: rect, dpr: dpr };
  }
  function fitView() {
    var img = state.image; if (!img) return; var box = resizeCanvas().rect, s = Math.min(box.width / img.w, box.height / img.h) * 0.98;
    state.view = { s: s, tx: (box.width - img.w * s) / 2, ty: (box.height - img.h * s) / 2, fit: s };
  }
  function render() {
    var dims = resizeCanvas(), v = state.view, img = state.image;
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, els.canvas.width, els.canvas.height); if (!img) return;
    ctx.setTransform(dims.dpr * v.s, 0, 0, dims.dpr * v.s, dims.dpr * v.tx, dims.dpr * v.ty);
    ctx.imageSmoothingEnabled = v.s < 3; ctx.filter = state.invert ? 'invert(1)' : 'none'; ctx.drawImage(img.base, 0, 0); ctx.filter = 'none';
    var px = 1 / v.s;
    state.results.forEach(function (r, i) {
      if (!r.pixels) return; var color = PALETTE[i % PALETTE.length], selected = r.id === state.selectedId;
      drawPath(ctx, r.pixels); ctx.globalAlpha = 0.14; ctx.fillStyle = color; ctx.fill(); ctx.globalAlpha = 1; ctx.lineWidth = (selected ? 3 : 1.6) * px; ctx.strokeStyle = color; ctx.stroke();
      ctx.fillStyle = '#fff'; ctx.font = '600 ' + 13 * px + 'px sans-serif'; ctx.textAlign = 'center'; ctx.shadowColor = '#000'; ctx.shadowBlur = 3 * px; ctx.fillText(r.label, r.center[0], r.center[1]); ctx.shadowBlur = 0;
      if (r.reference) { drawPath(ctx, r.reference.pixels); ctx.setLineDash([4 * px, 3 * px]); ctx.lineWidth = 1.5 * px; ctx.strokeStyle = '#22d3ee'; ctx.stroke(); ctx.setLineDash([]); }
    });
    (state.remote && state.remote.candidates || []).forEach(function (c) { drawPath(ctx, c.pixels); ctx.setLineDash([3 * px, 3 * px]); ctx.lineWidth = 1.5 * px; ctx.strokeStyle = '#e879f9'; ctx.stroke(); ctx.setLineDash([]); });
    var p = state.proposal;
    if (p && p.pixels) { drawPath(ctx, p.pixels); ctx.globalAlpha = 0.12; ctx.fillStyle = '#fbbf24'; ctx.fill(); ctx.globalAlpha = 1; ctx.setLineDash([6 * px, 4 * px]); ctx.lineWidth = 2 * px; ctx.strokeStyle = '#fbbf24'; ctx.stroke(); ctx.setLineDash([]); }
    if (state.box) { ctx.setLineDash([5 * px, 4 * px]); ctx.lineWidth = 1.5 * px; ctx.strokeStyle = '#93c5fd'; ctx.strokeRect(state.box.x, state.box.y, state.box.w, state.box.h); ctx.setLineDash([]); }
    state.clicks.forEach(function (c) { ctx.beginPath(); ctx.arc(c.p[0], c.p[1], 6 * px, 0, Math.PI * 2); ctx.fillStyle = c.label ? '#34d399' : '#fb7185'; ctx.fill(); ctx.lineWidth = 2 * px; ctx.strokeStyle = '#04120c'; ctx.stroke(); });
    if (state.refPoints.length) { drawPath(ctx, state.refPoints); ctx.lineWidth = 1.5 * px; ctx.strokeStyle = '#22d3ee'; ctx.stroke(); state.refPoints.forEach(function (q) { ctx.beginPath(); ctx.arc(q[0], q[1], 4 * px, 0, Math.PI * 2); ctx.fillStyle = '#22d3ee'; ctx.fill(); }); }
    state.measures.concat(state.ratioPoints.length ? [{ points: state.ratioPoints }] : []).forEach(function (m) {
      ctx.strokeStyle = '#e879f9'; ctx.lineWidth = 1.5 * px; ctx.beginPath(); m.points.forEach(function (q, i) { if (i) ctx.lineTo(q[0], q[1]); else ctx.moveTo(q[0], q[1]); }); ctx.stroke();
      m.points.forEach(function (q, i) { ctx.beginPath(); ctx.arc(q[0], q[1], 4 * px, 0, Math.PI * 2); ctx.fillStyle = '#e879f9'; ctx.fill(); ctx.fillStyle = '#fff'; ctx.font = '600 ' + 12 * px + 'px sans-serif'; ctx.textAlign = 'left'; ctx.fillText(['UCE', 'Cresta', 'Ápice'][i] || '', q[0] + 7 * px, q[1] - 6 * px); });
    });
  }

  /* ── Interfaz ─────────────────────────────────────────────────────────────────────────────── */
  function syncUI() {
    var has = !!state.image, p = state.proposal, ready = !!(p && p.pixels) && !state.busy, sweep = state.tool === 'sweep';
    document.querySelectorAll('[data-tool]').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.tool === state.tool)); });
    els.toolHelp.textContent = TOOL_HELP[state.tool] || '';
    els.sweepBox.hidden = !sweep; els.labelBox.hidden = sweep || state.tool === 'reference' || state.tool === 'ratio';
    var target = state.sweep.sequence[state.sweep.index];
    els.sweepTarget.textContent = target || 'Completo'; els.sweepProgress.textContent = state.sweep.sequence.length ? 'Pieza ' + Math.min(state.sweep.index + 1, state.sweep.sequence.length) + ' de ' + state.sweep.sequence.length : '';
    els.sweepSkip.disabled = !has || !target; els.sweepPrev.disabled = !has || state.sweep.index <= 0;
    els.modelBox.hidden = state.engine !== 'sam'; els.practiceNote.hidden = state.engine !== 'practica'; els.loadModel.disabled = state.loadingModel; els.loadModel.textContent = state.modelReady ? 'Recargar modelo' : state.loadingModel ? 'Cargando…' : 'Cargar modelo';
    els.approve.disabled = !ready || (sweep && !target); els.discard.disabled = !(state.clicks.length || state.box || p); els.undo.disabled = !(state.clicks.length || state.box || state.refPoints.length || state.ratioPoints.length);
    els.flags.replaceChildren();
    if (p) {
      (p.flags || []).forEach(function (f) { var d = document.createElement('div'); d.className = 'flag' + (f.code === 'fusion' || f.code === 'inconsistente' || f.code === 'vacia' ? ' bad' : ''); d.textContent = f.message; els.flags.append(d); });
      if (p.pixels) { var info = document.createElement('div'); info.className = 'flag good'; info.textContent = 'Propuesta: ' + p.pixels.length + ' vértices' + (p.agreement == null ? '' : ' · acuerdo entre variantes ' + percent(p.agreement * 100, 0) + ' %') + (p.cropped ? ' · recorte ampliado' : '') + '. Hasta que la apruebes es sólo una sugerencia.'; els.flags.append(info); }
    }
    // Resultados
    els.results.replaceChildren();
    state.results.forEach(function (r, i) {
      var li = document.createElement('li'); if (r.id === state.selectedId) li.setAttribute('aria-current', 'true');
      var button = document.createElement('button'); button.className = 'item'; button.type = 'button';
      var title = document.createElement('div'); title.textContent = r.label; title.style.fontWeight = '600'; title.style.color = PALETTE[i % PALETTE.length];
      var meta = document.createElement('div'); meta.className = 'meta'; meta.textContent = r.pixels ? percent(r.areaPct, 2) + ' % de la imagen · ' + r.vertices + ' vért.' + (r.reference ? ' · Dice ' + percent(r.reference.dice, 2) : '') : 'No evaluable';
      button.append(title, meta); button.addEventListener('click', function () { state.selectedId = r.id; syncUI(); render(); });
      var badge = document.createElement('span'); badge.className = 'state'; badge.textContent = r.state === 'aprobada' ? 'Aprobado' : 'No evaluable';
      li.append(button, badge); els.results.append(li);
    });
    els.resultsEmpty.hidden = state.results.length > 0;
    var sel = state.results.find(function (r) { return r.id === state.selectedId; });
    els.metrics.replaceChildren();
    if (sel && sel.pixels) {
      var lines = ['Área ' + percent(sel.areaPct, 2) + ' % de la imagen (' + Math.round(sel.areaPx) + ' px²)', 'Modo ' + sel.mode + ' · ' + Math.round(sel.ms) + ' ms' + (sel.agreement == null ? '' : ' · consenso ' + percent(sel.agreement * 100, 0) + ' %')];
      if (sel.reference) lines.push('Referencia: Dice ' + percent(sel.reference.dice, 3) + ' · IoU ' + percent(sel.reference.iou, 3) + ' · distancia p95 ' + percent(sel.reference.hd95Px, 1) + ' px (' + percent(sel.reference.hd95PctDiagonal, 2) + ' % de la diagonal)');
      lines.forEach(function (t) { var d = document.createElement('div'); d.textContent = t; els.metrics.append(d); });
    }
    els.measures.replaceChildren();
    state.measures.forEach(function (m) { var d = document.createElement('div'); d.textContent = 'Pérdida ósea relativa: ' + percent(m.percent, 0) + ' % de la longitud radicular. Medida del profesional asistida; sin escala calibrada.'; els.measures.append(d); });
    els.del.disabled = !sel;
    var any = state.results.length > 0 || state.measures.length > 0;
    [els.exportJson, els.exportCsv].forEach(function (b) { b.disabled = !has || !any; }); [els.exportOverlay, els.exportLabels].forEach(function (b) { b.disabled = !has || !state.results.some(function (r) { return r.pixels; }); });
    els.study.disabled = false;
    if (state.remote) remoteSync();
    if (typeof specSync === 'function') specSync();
  }
  function setTool(tool) {
    if (state.tool === tool) return; state.tool = tool; clearCurrent(); state.refPoints = []; state.ratioPoints = [];
    if (tool === 'sweep') sweepReset();
    say(tool === 'sweep' ? 'Barrido: haz clic en la pieza ' + (state.sweep.sequence[state.sweep.index] || '—') + '.' : 'Herramienta: ' + document.querySelector('[data-tool="' + tool + '"]').textContent + '.'); syncUI(); render();
  }
  function resetSession(keepEngine) {
    clearCurrent(); state.results = []; state.measures = []; state.selectedId = null; state.refPoints = []; state.ratioPoints = []; state.nextId = 1; state.variants.clear(); state.encoded.clear();
    if (worker) call('reset').catch(function () {});
    state.sweep = { sequence: [], index: 0 }; if (state.tool === 'sweep') sweepReset();
    if (state.remote && typeof remoteReset === 'function') remoteReset();
    if (typeof specReset === 'function') specReset();
    if (!keepEngine) { state.image = null; els.empty.hidden = false; els.info.textContent = 'Sin imagen cargada.'; els.file.value = ''; }
  }

  /* ── Punteros ─────────────────────────────────────────────────────────────────────────────── */
  var pointers = new Map(), gesture = null;
  function toImage(e) { var r = els.canvas.getBoundingClientRect(), v = state.view; return [(e.clientX - r.left - v.tx) / v.s, (e.clientY - r.top - v.ty) / v.s]; }
  function inside(p) { var img = state.image; return img && p[0] >= 0 && p[1] >= 0 && p[0] < img.w && p[1] < img.h; }
  function zoomAt(factor, cx, cy) { var v = state.view, next = Math.max(v.fit * 0.5, Math.min(v.fit * 24, v.s * factor)), k = next / v.s; v.tx = cx - (cx - v.tx) * k; v.ty = cy - (cy - v.ty) * k; v.s = next; render(); }
  els.canvas.addEventListener('contextmenu', function (e) { e.preventDefault(); });
  els.canvas.addEventListener('wheel', function (e) { if (!state.image) return; e.preventDefault(); var r = els.canvas.getBoundingClientRect(); zoomAt(Math.exp(-e.deltaY * 0.0015), e.clientX - r.left, e.clientY - r.top); }, { passive: false });
  els.canvas.addEventListener('pointerdown', function (e) {
    if (!state.image) return; els.canvas.setPointerCapture(e.pointerId); pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) { var pts = Array.from(pointers.values()); gesture = { type: 'pinch', d: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y), cx: (pts[0].x + pts[1].x) / 2, cy: (pts[0].y + pts[1].y) / 2 }; return; }
    var pan = state.tool === 'move' || state.spaceDown || e.button === 1;
    gesture = { type: pan ? 'pan' : state.tool === 'box' ? 'box' : 'tap', x: e.clientX, y: e.clientY, button: e.button, shift: e.shiftKey, start: toImage(e), tx: state.view.tx, ty: state.view.ty, moved: false };
  });
  els.canvas.addEventListener('pointermove', function (e) {
    var img = state.image; if (img) { var q = toImage(e); els.coords.textContent = inside(q) ? Math.round(q[0]) + ', ' + Math.round(q[1]) + ' px' : ''; }
    if (!pointers.has(e.pointerId)) return; pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (!gesture) return;
    if (gesture.type === 'pinch' && pointers.size === 2) { var pts = Array.from(pointers.values()), d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y), r = els.canvas.getBoundingClientRect(); zoomAt(d / gesture.d, (pts[0].x + pts[1].x) / 2 - r.left, (pts[0].y + pts[1].y) / 2 - r.top); gesture.d = d; return; }
    var dx = e.clientX - gesture.x, dy = e.clientY - gesture.y; if (Math.hypot(dx, dy) > 5) gesture.moved = true;
    if (gesture.type === 'pan') { state.view.tx = gesture.tx + dx; state.view.ty = gesture.ty + dy; render(); }
    else if (gesture.type === 'box' && gesture.moved) { var end = toImage(e), s = gesture.start; state.box = { x: Math.min(s[0], end[0]), y: Math.min(s[1], end[1]), w: Math.abs(end[0] - s[0]), h: Math.abs(end[1] - s[1]) }; render(); }
  });
  function endPointer(e) {
    pointers.delete(e.pointerId); var g = gesture; if (!g) return; if (pointers.size) return; gesture = null;
    if (g.type === 'pinch' || g.type === 'pan') return;
    if (g.type === 'box') {
      if (state.box && state.box.w > 8 && state.box.h > 8) { state.box.x = Math.max(0, state.box.x); state.box.y = Math.max(0, state.box.y); propose(); } else state.box = null;
      syncUI(); render(); return;
    }
    if (g.moved || !inside(g.start)) return;
    var point = g.start;
    if (state.tool === 'click' || state.tool === 'sweep') {
      if (state.tool === 'sweep' && !state.sweep.sequence[state.sweep.index]) { say('El barrido está completo.', 'ok'); return; }
      state.clicks.push({ p: point, label: (g.button === 2 || g.shift || els.exclude.checked) ? 0 : 1 }); propose();
    } else if (state.tool === 'reference') { state.refPoints.push(point); syncUI(); render(); }
    else if (state.tool === 'ratio') addRatioPoint(point);
  }
  els.canvas.addEventListener('pointerup', endPointer); els.canvas.addEventListener('pointercancel', function (e) { pointers.delete(e.pointerId); gesture = null; });
  els.canvas.addEventListener('dblclick', function () { if (state.tool === 'reference' && state.refPoints.length >= 3) { state.refPoints.pop(); closeReference(); } });

  /* ── Eventos ──────────────────────────────────────────────────────────────────────────────── */
  document.querySelectorAll('[data-tool]').forEach(function (b) { b.addEventListener('click', function () { setTool(b.dataset.tool); }); });
  els.file.addEventListener('change', function () { loadFile(els.file.files && els.file.files[0]); });
  ['dragover', 'drop'].forEach(function (name) { els.stage.addEventListener(name, function (e) { e.preventDefault(); if (name === 'drop' && e.dataTransfer.files[0]) loadFile(e.dataTransfer.files[0]); }); });
  els.engine.addEventListener('change', function () { state.engine = els.engine.value; state.encoded.clear(); clearCurrent(); say(state.engine === 'sam' ? 'Motor SAM: carga el modelo para empezar.' : 'Motor de práctica (no es IA).'); syncUI(); render(); });
  els.model.addEventListener('change', function () { state.modelReady = false; state.encoded.clear(); els.modelBar.style.width = '0'; els.modelNote.textContent = 'Modelo cambiado: vuelve a cargarlo.'; syncUI(); });
  els.loadModel.addEventListener('click', loadModel);
  [els.variant, els.optZoom, els.optConsensus].forEach(function (c) { c.addEventListener('change', function () { if (state.clicks.length || state.box) propose(); }); });
  els.sweepDeciduous.addEventListener('change', function () { sweepReset(); syncUI(); });
  els.sweepSkip.addEventListener('click', skipTooth); els.sweepPrev.addEventListener('click', prevTooth);
  els.approve.addEventListener('click', approve); els.discard.addEventListener('click', discard); els.undo.addEventListener('click', undo);
  els.del.addEventListener('click', function () { if (state.selectedId != null) removeResult(state.selectedId); });
  $('zoom-in').addEventListener('click', function () { var r = els.canvas.getBoundingClientRect(); zoomAt(1.4, r.width / 2, r.height / 2); });
  $('zoom-out').addEventListener('click', function () { var r = els.canvas.getBoundingClientRect(); zoomAt(1 / 1.4, r.width / 2, r.height / 2); });
  $('zoom-fit').addEventListener('click', function () { fitView(); render(); });
  $('view-invert').addEventListener('click', function (e) { state.invert = !state.invert; e.currentTarget.setAttribute('aria-pressed', String(state.invert)); render(); });
  els.exportJson.addEventListener('click', function () { download('smyl-rx-lab-' + stamp() + '.json', new Blob([JSON.stringify(buildExport(), null, 2)], { type: 'application/json' })); });
  els.exportCsv.addEventListener('click', function () { download('smyl-rx-lab-' + stamp() + '.csv', new Blob(['﻿' + buildCsv()], { type: 'text/csv;charset=utf-8' })); });
  els.exportOverlay.addEventListener('click', async function () { download('smyl-rx-lab-superpuesto-' + stamp() + '.png', await exportImage(true)); });
  els.exportLabels.addEventListener('click', async function () { download('smyl-rx-lab-etiquetas-' + stamp() + '.png', await exportImage(false)); });
  els.clear.addEventListener('click', function () { resetSession(false); say('Sesión borrada. La imagen y los contornos ya no están en memoria.', 'ok'); syncUI(); render(); });
  document.addEventListener('keydown', function (e) {
    var tag = (e.target && e.target.tagName) || '', typing = tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA';
    var onControl = typing || tag === 'BUTTON' || tag === 'A';
    if (e.code === 'Space' && !onControl) { state.spaceDown = true; e.preventDefault(); return; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !typing) { e.preventDefault(); undo(); return; }
    if (typing && !(e.key === 'Enter' && e.target === els.label)) return;
    if (e.key === 'Enter' && onControl && e.target !== els.label) return;
    if (e.key === 'Enter') { e.preventDefault(); if (state.tool === 'reference') closeReference(); else approve(); }
    else if (e.key === 'Escape') { if (state.refPoints.length) { state.refPoints = []; syncUI(); render(); } else discard(); }
  });
  document.addEventListener('keyup', function (e) { if (e.code === 'Space') state.spaceDown = false; });
  window.addEventListener('resize', function () { if (state.image) { fitView(); render(); } });

  /* ── Motor remoto opcional: SAM 3 en Replicate, sólo para comparar ───────────────────────── */
  var REMOTE = { url: 'https://rpxshsiwoxdbuevjjpfw.supabase.co', key: 'sb_publishable_2YmASbqlTpFXz12VxzzKJw_m9TWVLLo', side: 1600, maxBytes: 1400000, pollMs: 2500, maxMs: 240000 };
  var rm = { confirm: $('remote-confirm'), prompt: $('remote-prompt'), threshold: $('remote-threshold'), start: $('remote-start'), cancel: $('remote-cancel'), status: $('remote-status'), list: $('remote-list'), pill: $('privacy-pill'), pillText: $('privacy-text') };
  state.remote = { running: false, token: 0, id: null, candidates: [], sent: false, info: null, ticket: null, dropped: null };
  var supa = null;
  function rsay(t) { rm.status.textContent = t; if (t) say(t, /no |error|inicia|sólo|tard|saturad|cancel/i.test(t) ? 'warn' : ''); }
  function remoteSync() { if (!rm.start) return; rm.start.disabled = state.remote.running; rm.cancel.hidden = !state.remote.running; }
  function loadSupabase() {
    if (window.supabase) return Promise.resolve();
    return new Promise(function (resolve, reject) { var sc = document.createElement('script'); sc.src = 'vendor/supabase-js-2.117.3.js'; sc.onload = resolve; sc.onerror = function () { reject(new Error('No se pudo cargar el cliente de sesión.')); }; document.head.append(sc); });
  }
  async function accessToken() {
    await loadSupabase();
    if (!supa) supa = window.supabase.createClient(REMOTE.url, REMOTE.key, { auth: { autoRefreshToken: false, detectSessionInUrl: false } });
    var r = await supa.auth.getSession(), session = r && r.data && r.data.session;
    if (!session) throw new Error('Inicia sesión en SMYL (en este mismo navegador) y vuelve a intentarlo.');
    return session.access_token;
  }
  async function callRemote(action, payload) {
    var token = await accessToken();
    var res = await fetch(REMOTE.url + '/functions/v1/radiograph-sam-lab', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token, apikey: REMOTE.key }, body: JSON.stringify(Object.assign({ action: action }, payload || {})), cache: 'no-store', signal: AbortSignal.timeout(action === 'start' ? 90000 : 45000) }).catch(function (e) { throw new Error(e && e.name === 'TimeoutError' ? 'El servicio no respondió a tiempo. Revisa que la función esté desplegada y sus secretos configurados.' : 'No se pudo contactar a la función (' + ((e && e.message) || 'sin conexión') + ').'); });
    var data = null; try { data = await res.json(); } catch (e) { data = null; }
    if (!res.ok) { var err = new Error((data && data.error) || 'El servicio respondió con error ' + res.status + '.'); err.status = res.status; throw err; }
    return data || {};
  }
  function toBase64(blob) { return new Promise(function (resolve, reject) { var fr = new FileReader(); fr.onload = function () { resolve(String(fr.result).split(',')[1] || ''); }; fr.onerror = function () { reject(new Error('No se pudo preparar la imagen.')); }; fr.readAsDataURL(blob); }); }
  async function remoteImage() {
    var img = state.image, k = Math.min(1, REMOTE.side / Math.max(img.w, img.h)), c = document.createElement('canvas'); c.width = Math.max(1, Math.round(img.w * k)); c.height = Math.max(1, Math.round(img.h * k));
    c.getContext('2d').drawImage(img.base, 0, 0, c.width, c.height);
    for (var q = 0.9; q >= 0.4; q -= 0.1) { var blob = await new Promise(function (r) { c.toBlob(r, 'image/jpeg', q); }); if (blob && blob.size <= REMOTE.maxBytes) return { blob: blob, w: c.width, h: c.height }; }
    throw new Error('La imagen sigue siendo demasiado pesada para enviarla.');
  }
  async function decodeMask(b64) {
    var img = state.image, bytes = Uint8Array.from(atob(b64), function (ch) { return ch.charCodeAt(0); }), bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    var c = document.createElement('canvas'); c.width = img.w; c.height = img.h; var x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(bmp, 0, 0, img.w, img.h);
    var d = x.getImageData(0, 0, img.w, img.h).data, m = new Uint8Array(img.w * img.h), n = 0;
    for (var i = 0; i < m.length; i++) if (d[i * 4 + 3] > 127 && d[i * 4] > 127) { m[i] = 1; n++; }
    return n ? m : null;
  }
  function candidateFrom(mask, index) {
    var img = state.image, seed = null;
    for (var i = 0; i < mask.length && !seed; i++) if (mask[i]) seed = [i % img.w, Math.floor(i / img.w)];
    var poly = C.maskToPolygon(mask, img.w, img.h, seed); if (!poly) return null;
    var best = { iou: null, label: null };
    approvedTeeth().concat(state.results.filter(function (r) { return r.kind !== 'tooth' && r.pixels && r.state === 'aprobada'; })).forEach(function (r) { var v = C.polygonIoU(poly.pixels, r.pixels, img.w, img.h); if (best.iou == null || v > best.iou) best = { iou: v, label: r.label }; });
    var area = C.polygonArea(poly.pixels);
    return { n: index, pixels: poly.pixels, geometry: poly.geometry, pieces: poly.pieces, areaPct: area / (img.w * img.h) * 100, vertices: poly.pixels.length, best: best, center: [poly.pixels.reduce(function (a, q) { return a + q[0]; }, 0) / poly.pixels.length, poly.pixels.reduce(function (a, q) { return a + q[1]; }, 0) / poly.pixels.length] };
  }
  function remoteRecompare() { var img = state.image; state.remote.candidates.forEach(function (c) { var best = { iou: null, label: null }; state.results.forEach(function (r) { if (!r.pixels || r.state !== 'aprobada') return; var v = C.polygonIoU(c.pixels, r.pixels, img.w, img.h); if (best.iou == null || v > best.iou) best = { iou: v, label: r.label }; }); c.best = best; }); remoteList(); }
  function remoteList() {
    rm.list.replaceChildren();
    state.remote.candidates.forEach(function (c) {
      var li = document.createElement('li'), b = document.createElement('button'); b.type = 'button'; b.className = 'item';
      var t = document.createElement('div'); t.style.fontWeight = '600'; t.textContent = 'Candidato ' + c.n + ' · ' + percent(c.areaPct, 2) + ' % de la imagen';
      var m = document.createElement('div'); m.className = 'meta'; m.textContent = c.vertices + ' vért.' + (c.pieces > 1 ? ' · ' + c.pieces + ' piezas separadas (sólo se usa la mayor)' : '') + (c.best.iou == null ? ' · sin contorno aprobado para comparar' : ' · IoU ' + percent(c.best.iou, 3) + ' con «' + c.best.label + '»');
      b.append(t, m); b.addEventListener('click', function () { useCandidate(c); }); li.append(b); rm.list.append(li);
    });
  }
  function useCandidate(c) {
    clearCurrent();
    state.proposal = { pixels: c.pixels, geometry: c.geometry, flags: [{ code: 'remoto', message: 'Candidato de SAM 3 (remoto). Revísalo igual que uno local.' }].concat(c.pieces > 1 ? [{ code: 'fusion', message: 'El resultado tenía varias piezas separadas; sólo se usa la mayor.' }] : []), agreement: null, ms: 0, mode: 'sam3-remoto', source: 'remoto', pieces: c.pieces, scores: null, cropped: false, prompts: null };
    say('Candidato ' + c.n + ' como propuesta. Apruébalo o descártalo.', 'ok'); syncUI(); render();
  }
  // Franja de privacidad: una sola para todo lo que puede sacar la imagen (SAM 3 en Replicate y el análisis del piloto en Anthropic).
  var sentTo = {};
  function markSent(provider) {
    sentTo[provider] = true; rm.pill.classList.add('sent');
    var names = []; if (sentTo.replicate) names.push('SAM 3 · Replicate'); if (sentTo.anthropic) names.push('Claude · Anthropic');
    rm.pillText.textContent = 'Esta sesión envió una imagen a ' + (names.length > 1 ? 'servicios externos (' + names.join(' y ') + ')' : 'un servicio externo (' + names[0] + ')');
  }
  function remoteMarkSent() { markSent('replicate'); }
  async function remoteRun() {
    var r = state.remote; if (r.running) return;
    if (!state.image) { rsay('Primero carga una radiografía (paso 1).'); return; }
    if (!rm.confirm.checked) { rsay('Marca la casilla de confirmación para poder enviar la imagen.'); return; }
    var th = Number(String(rm.threshold.value).replace(',', '.')), text = rm.prompt.value.trim();
    if (!(th >= 0.02 && th <= 0.6)) { rsay('El umbral debe estar entre 0,02 y 0,6.'); return; }
    if (!text) { rsay('Escribe qué buscar.'); return; }
    var mine = ++r.token; r.running = true; r.candidates = []; remoteList(); remoteSync();
    try {
      rsay('Preparando la imagen…'); var prepared = await remoteImage();
      if (mine !== r.token) return; rsay('Enviando…');
      var started = await callRemote('start', { confirm: true, mime: 'image/jpeg', imageBase64: await toBase64(prepared.blob), prompt: text, threshold: th });
      remoteMarkSent();
      var id = started.predictionId, ticket = started.ticket;
      if (mine !== r.token) { callRemote('cancel', { predictionId: id, ticket: ticket }).catch(function () {}); return; }
      r.id = id; r.ticket = ticket; r.info = { prompt: text, threshold: th, sentAt: new Date().toISOString(), sentWidth: prepared.w, sentHeight: prepared.h, provider: 'replicate', model: 'SAM 3 (texto)', version: started.version || null };
      r.sent = true;
      var t0 = Date.now(), result = null;
      while (mine === r.token && Date.now() - t0 < REMOTE.maxMs) {
        rsay('SAM 3 está procesando… ' + Math.round((Date.now() - t0) / 1000) + ' s');
        await new Promise(function (ok) { setTimeout(ok, REMOTE.pollMs); }); if (mine !== r.token) return;
        var st = await callRemote('status', { predictionId: id, ticket: ticket });
        if (st.status === 'succeeded') { result = st; break; }
        if (st.status === 'failed' || st.status === 'canceled') throw new Error(st.status === 'canceled' ? 'La predicción se canceló.' : 'SAM 3 no pudo procesar la imagen.');
      }
      if (mine !== r.token) return; if (!result) throw new Error('SAM 3 tardó demasiado; se canceló.');
      var made = [];
      for (var i = 0; i < result.masks.length; i++) { var mask = await decodeMask(result.masks[i].png); if (mine !== r.token) return; var c = mask && candidateFrom(mask, made.length + 1); if (c) made.push(c); }
      var raw = made.length, panoramic = els.study.value === 'panoramic', maxPct = panoramic ? 5 : 20, plausible = made.filter(function (c) { return c.areaPct >= 0.05 && c.areaPct <= maxPct; });
      var lows = plausible.map(function (c) { var l = lowMask(c.pixels); return { mask: l.mask, area: C.polygonArea(c.pixels) }; }), keep = C.dedupeRegions(lows);
      made = keep.map(function (k) { return plausible[k]; }).sort(function (a, b) { return a.center[0] - b.center[0]; }); made.forEach(function (c, k) { c.n = k + 1; });
      r.dropped = { raw: raw, outOfRange: raw - plausible.length, duplicates: plausible.length - made.length };
      r.candidates = made; remoteList(); render();
      rsay(made.length ? made.length + ' candidato(s)' + (r.dropped && r.dropped.raw > made.length ? ' (de ' + r.dropped.raw + ': se quitaron ' + r.dropped.duplicates + ' repetidos y ' + r.dropped.outOfRange + ' de tamaño poco probable)' : '') + '. Elige uno para revisarlo como propuesta.' : 'SAM 3 no devolvió contornos para «' + text + '». Prueba con otro texto o un umbral menor.');
    } catch (error) {
      // La franja ámbar sólo si la imagen pudo salir: un rechazo previo al envío (permisos, configuración, tamaño) no cuenta.
      if (mine === r.token && !(error.status === 400 || error.status === 401 || error.status === 403 || error.status === 413 || /desactivado|no está configurado|no tiene clínicas|autorizada|Inicia sesión|Marca la casilla/.test(error.message))) remoteMarkSent();
      if (mine === r.token) { rsay(error.message); if (r.id) callRemote('cancel', { predictionId: r.id, ticket: r.ticket }).catch(function () {}); }
    } finally { if (mine === r.token) { r.running = false; r.id = null; remoteSync(); } }
  }
  function remoteCancel() { var r = state.remote, id = r.id, ticket = r.ticket; r.token++; r.running = false; r.id = null; remoteSync(); rsay('Cancelado.'); if (id) callRemote('cancel', { predictionId: id, ticket: ticket }).catch(function () {}); }
    if (rm.confirm && rm.start && rm.cancel) { rm.confirm.addEventListener('change', remoteSync); rm.start.addEventListener('click', remoteRun); rm.cancel.addEventListener('click', remoteCancel); }
  function remoteReset() { if (!rm.confirm) return; var r = state.remote; r.token++; r.running = false; r.id = null; r.ticket = null; r.sent = false; r.info = null; r.dropped = null; rm.confirm.checked = false; r.candidates = []; remoteList(); remoteSync(); rsay(''); }


  /* ── Análisis por IA (piloto cerrado): Claude describe una imagen de PRUEBA; sólo señales por confirmar ─────────────────────── */
  var SPEC = { side: 1600, quality: 0.85, timeoutMs: 120000, notice: 'Señales candidatas por confirmar por el profesional. No es un diagnóstico ni un informe clínico. Piloto cerrado sin aprobación clínica ni regulatoria; solo imágenes de prueba.',
    byStudy: { panoramic: 'panoramica', periapical: 'periapical', bitewing: 'aleta_mordida' }, qualityText: { usable: 'utilizable', limited: 'limitada', unusable: 'no utilizable' } };
  // Glosario fijo, escrito por nosotros: describe cómo se ve o dónde está; no dice qué significa clínicamente. Las raíces se buscan sin acentos ni mayúsculas, al inicio de palabra.
  var SPEC_GLOSSARY = [
    { term: 'Radiolúcida / radiolucidez', keys: ['radiolucid'], def: 'zona más oscura en la radiografía: deja pasar más rayos X' },
    { term: 'Radiopaca / radiopacidad', keys: ['radiopac'], def: 'zona más clara en la radiografía: deja pasar menos rayos X' },
    { term: 'Solapamiento / superposición', keys: ['solapamiento', 'superposicion'], def: 'dos estructuras se encimaron en la imagen y se ven como una sola' },
    { term: 'Interproximal', keys: ['interproximal'], def: 'entre dos piezas vecinas' },
    { term: 'Ápice / apical', keys: ['apice', 'apical'], def: 'punta de la raíz' },
    { term: 'Periapical', keys: ['periapical'], def: 'alrededor de la punta de la raíz' },
    { term: 'Cresta ósea', keys: ['cresta osea'], def: 'borde del hueso que rodea a las piezas' },
    { term: 'Lámina dura', keys: ['lamina dura'], def: 'línea clara delgada que rodea la raíz' },
    { term: 'Sínfisis', keys: ['sinfisis'], def: 'parte central del mentón, donde se unen las dos mitades de la mandíbula' },
    { term: 'Cóndilo', keys: ['condilo'], def: 'extremo superior de la mandíbula que forma la articulación' },
    { term: 'Plano oclusal', keys: ['plano oclusal'], def: 'línea imaginaria por donde se tocan las piezas de arriba y de abajo' },
    { term: 'Proyección', keys: ['proyeccion'], def: 'el ángulo y la forma en que se tomó la imagen' },
    { term: 'Valorable', keys: ['valorable'], def: 'que se puede leer con claridad en esta imagen' },
    { term: 'Cortical', keys: ['cortical'], def: 'capa externa del hueso, que se ve como un borde más claro' },
    { term: 'Superficie proximal', keys: ['superficie proximal', 'superficies proximales'], def: 'cara de una pieza que mira hacia la pieza vecina' },
    { term: 'Distal', keys: ['distal'], def: 'lado de la pieza más alejado del centro de la arcada' },
    { term: 'Sextante', keys: ['sextante'], def: 'una de las seis zonas en que se divide la arcada (tres arriba y tres abajo)' },
    { term: 'Apófisis coronoides', keys: ['apofisis coronoides'], def: 'saliente puntiagudo en la parte alta de la rama de la mandíbula' },
    { term: 'Conducto mandibular', keys: ['conducto mandibular'], def: 'canal dentro de la mandíbula por donde pasa un nervio' }
  ];
  var SPEC_MAX = 5, SPEC_STATES = { pending: 'Pendiente', reviewed: 'Marcada como revisada', discarded: 'Marcada como descartada' };
  var sp = { modality: $('spec-modality'), test: $('spec-test'), external: $('spec-external'), start: $('spec-start'), why: $('spec-why'), status: $('spec-status'), out: $('spec-out'), notice: $('spec-notice'), quality: $('spec-quality'), list: $('spec-list'), extra: $('spec-extra'), limits: $('spec-limits') };
  var specState = { running: false, token: 0 };
  function ssay(t, tone) { sp.status.textContent = t; if (t) say(t, tone || ''); }
  function specMissing() {
    var m = []; if (!state.image) m.push('cargar una radiografía de prueba (paso 1)'); if (!sp.test.checked) m.push('marcar que es una imagen de prueba, sin datos identificables de pacientes'); if (!sp.external.checked) m.push('marcar que entiendes que la imagen se envía a un servicio externo de IA (Anthropic)');
    return m;
  }
  function specSync() {
    if (!sp.start) return;
    var missing = specMissing();
    sp.start.disabled = specState.running; sp.start.textContent = specState.running ? 'Analizando… (hasta 2 min)' : 'Analizar con IA';
    sp.why.textContent = specState.running ? 'La imagen ya se envió; espera la respuesta.' : missing.length ? 'Para analizar falta: ' + missing.join('; ') + '.' : 'Listo: la imagen se reducirá a ' + SPEC.side + ' px y se enviará a un servicio externo.';
  }
  function specClear() { sp.out.hidden = true; sp.notice.textContent = ''; sp.quality.replaceChildren(); sp.list.replaceChildren(); sp.extra.replaceChildren(); sp.limits.replaceChildren(); }
  function specReset() { if (!sp.start) return; specState.token++; specState.running = false; sp.test.checked = false; sp.external.checked = false; specClear(); sp.status.textContent = ''; specSync(); }
  // Reduce a ≤ 1600 px de lado largo y codifica JPEG calidad 0.85 en un canvas: no viaja el archivo original ni su nombre ni sus metadatos.
  async function specImage() {
    var img = state.image, k = Math.min(1, SPEC.side / Math.max(img.w, img.h)), c = document.createElement('canvas'); c.width = Math.max(1, Math.round(img.w * k)); c.height = Math.max(1, Math.round(img.h * k));
    c.getContext('2d').drawImage(img.base, 0, 0, c.width, c.height);
    var blob = await new Promise(function (r) { c.toBlob(r, 'image/jpeg', SPEC.quality); });
    if (!blob) throw new Error('No se pudo preparar la imagen.');
    return { b64: await toBase64(blob), w: c.width, h: c.height };
  }
  async function specCall(payload) {
    var token = await accessToken();
    var res = await fetch(REMOTE.url + '/functions/v1/radiograph-specialist-pilot', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token, apikey: REMOTE.key }, body: JSON.stringify(payload), cache: 'no-store', signal: AbortSignal.timeout(SPEC.timeoutMs) }).catch(function (e) { var err = new Error(e && e.name === 'TimeoutError' ? 'El análisis no respondió en 2 minutos. Puede que la imagen sí haya llegado al servicio; inténtalo de nuevo más tarde.' : 'No se pudo contactar a la función del piloto (' + ((e && e.message) || 'sin conexión') + ').'); err.status = 0; throw err; });
    var data = null; try { data = await res.json(); } catch (e) { data = null; }
    if (!res.ok) {
      var fallback = { 403: 'Esta cuenta no está autorizada para el piloto (sólo la persona titular de una clínica incluida en la lista).', 429: 'Se alcanzó el límite de análisis por hora del piloto. Intenta más tarde.', 503: 'El piloto no está disponible por ahora.' }[res.status] || 'El servicio respondió con error ' + res.status + '.';
      var err = new Error((data && typeof data.error === 'string' && data.error) || fallback); err.status = res.status; throw err;
    }
    return data || {};
  }
  function specLine(parent, label, text) { var d = document.createElement('div'); d.className = 'meta'; var b = document.createElement('b'); b.textContent = label + ' '; d.append(b, document.createTextNode(String(text))); parent.append(d); }
  function specFold(t) { return String(t).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase(); }
  function specGlossaryFor(texts) {
    var hay = ' ' + specFold(texts.join(' \n ')); // raíz al inicio de palabra: «apical» no coincide dentro de «periapical»
    return SPEC_GLOSSARY.filter(function (g) { return g.keys.some(function (k) { return new RegExp('[^a-z]' + k).test(hay); }); });
  }
  // Marca solo en pantalla: estado en la memoria del cliente, sin guardar nada.
  function specSignal(o) {
    var li = document.createElement('li'), box = document.createElement('div'), st = 'pending'; li.style.gridTemplateColumns = 'minmax(0,1fr)';
    var t = document.createElement('div'); t.style.fontWeight = '600'; t.style.overflowWrap = 'anywhere'; t.textContent = String(o.id || '') + ' · ' + String(o.location || ''); box.append(t);
    specLine(box, 'Qué se ve:', o.seen || ''); specLine(box, 'Qué debe confirmar el profesional:', o.toConfirm || '');
    var row = document.createElement('div'), label = document.createElement('span'); row.style.cssText = 'display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin-top:6px'; label.className = 'state'; label.setAttribute('data-spec-state', '');
    var rev = document.createElement('button'), dis = document.createElement('button'); [rev, dis].forEach(function (b) { b.type = 'button'; b.className = 'tool'; }); rev.textContent = 'Ya la revisé'; dis.textContent = 'Descartar';
    function paint() { label.textContent = SPEC_STATES[st]; rev.setAttribute('aria-pressed', String(st === 'reviewed')); dis.setAttribute('aria-pressed', String(st === 'discarded')); li.style.opacity = st === 'discarded' ? '0.55' : ''; }
    rev.addEventListener('click', function () { st = st === 'reviewed' ? 'pending' : 'reviewed'; paint(); });
    dis.addEventListener('click', function () { st = st === 'discarded' ? 'pending' : 'discarded'; paint(); });
    paint(); row.append(label, rev, dis); box.append(row); li.append(box); return li;
  }
  // Todo texto del servidor entra con textContent. Si la forma no es la esperada, no se muestra nada.
  function specRender(data) {
    var all = Array.isArray(data.observations) ? data.observations.slice(0, 10) : null, lims = Array.isArray(data.limitations) ? data.limitations.slice(0, 6) : null;
    if (data.ok !== true || !all || !lims || !SPEC.qualityText[data.imageQuality]) throw new Error('La respuesta del servicio no tuvo el formato esperado.');
    var obs = all.slice(0, SPEC_MAX);
    specClear(); sp.out.hidden = false; sp.notice.textContent = SPEC.notice;
    specLine(sp.quality, 'Calidad de la imagen:', SPEC.qualityText[data.imageQuality] + (data.qualityNote ? '. ' + data.qualityNote : ''));
    obs.forEach(function (o) { sp.list.append(specSignal(o)); });
    if (!obs.length) { var le = document.createElement('li'); specLine(le, '', 'Sin señales para mostrar. Esto no significa que no haya nada: revisa la imagen y los límites.'); sp.list.append(le); }
    if (all.length > SPEC_MAX) specLine(sp.extra, '', 'Se muestran ' + SPEC_MAX + ' de ' + all.length + ' señales; las otras ' + (all.length - SPEC_MAX) + ' no aparecen aquí y no se revisaron.');
    if (obs.length) specLine(sp.extra, '', 'Estas marcas son solo para tu revisión en pantalla: no se guardan');
    var texts = []; if (data.qualityNote) texts.push(String(data.qualityNote));
    obs.forEach(function (o) { texts.push(String(o.location || ''), String(o.seen || ''), String(o.toConfirm || '')); }); lims.forEach(function (l) { texts.push(String(l)); });
    var terms = specGlossaryFor(texts);
    if (terms.length) {
      var det = document.createElement('details'), sum = document.createElement('summary'); sum.textContent = 'Glosario de esta lectura'; det.append(sum);
      terms.forEach(function (g) { specLine(det, g.term + ':', g.def); });
      sp.extra.append(det);
    }
    if (lims.length) { specLine(sp.limits, 'Límites del análisis:', ''); lims.forEach(function (l) { var d = document.createElement('div'); d.className = 'meta'; d.textContent = '• ' + String(l); sp.limits.append(d); }); }
  }
  async function specRun() {
    if (specState.running) return;
    var missing = specMissing(); if (missing.length) { ssay('Antes de analizar: ' + missing.join('; ') + '.', 'warn'); return; }
    var mine = ++specState.token; specState.running = true; specClear(); specSync();
    try {
      ssay('Preparando la imagen…'); var prepared = await specImage(); if (mine !== specState.token) return;
      ssay('Enviando la imagen de prueba al servicio de IA… puede tardar hasta 2 minutos.');
      var data = await specCall({ modality: sp.modality.value, imageBase64: prepared.b64, mime: 'image/jpeg', testImageConfirmed: true });
      markSent('anthropic'); if (mine !== specState.token) return;
      if (data.ok === false && data.code === 'output_rejected') { var cat = typeof data.category === 'string' && /^[a-zA-Z_ \/()áéíóúñ]{1,40}$/.test(data.category) ? ' (regla: ' + data.category + (typeof data.token === 'string' && /^[\w \-áéíóúñ]{1,30}$/.test(data.token) ? '; palabra: «' + data.token + '»' : '') + ')' : ''; ssay('La salida no cumplió las reglas de lenguaje y no se muestra' + cat + '. Si lo intentas de nuevo, la imagen se envía otra vez.', 'warn'); return; }
      specRender(data); ssay('Análisis listo: ' + Math.min(data.observations.length, SPEC_MAX) + ' señal(es) por confirmar. No es un diagnóstico.', 'ok');
    } catch (error) {
      // La franja ámbar sólo si la imagen pudo salir: un rechazo previo (permisos, configuración, tamaño, modalidad aún no disponible) no cuenta.
      var before = error.status === 400 || error.status === 401 || error.status === 403 || error.status === 413 || error.status === 503 || /Inicia sesión|preparar la imagen|cliente de sesión/.test(error.message);
      if (mine === specState.token) { if (!before) markSent('anthropic'); specClear(); ssay(error.message, 'error'); }
    } finally { if (mine === specState.token) { specState.running = false; specSync(); } }
  }
  if (sp.start) {
    [sp.test, sp.external].forEach(function (c) { c.addEventListener('change', specSync); });
    sp.start.addEventListener('click', specRun);
    els.study.addEventListener('change', function () { if (SPEC.byStudy[els.study.value]) sp.modality.value = SPEC.byStudy[els.study.value]; });
  }

  var requested = new URLSearchParams(location.search).get('motor');
  if (requested === 'practica') { els.engine.value = 'practica'; state.engine = 'practica'; }
  syncUI(); render();
})();
