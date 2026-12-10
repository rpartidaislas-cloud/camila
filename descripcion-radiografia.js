// Descripción de radiografías con IA (piloto cerrado): página simple para la persona que revisa.
// Solo imágenes de PRUEBA. Nada se guarda: ni en el navegador ni en el servidor desde esta página. Todo texto del servidor entra con textContent.
// Opcional (tercera casilla): contornos de SAM 3 (Replicate) dibujados sobre la imagen. Es un análisis aparte: nada de SAM se envía a la IA de descripción.
(function () {
  'use strict';
  function $(id) { return document.getElementById(id); }
  var C = window.SmylRxLabCore;
  var REMOTE = { url: 'https://rpxshsiwoxdbuevjjpfw.supabase.co', key: 'sb_publishable_2YmASbqlTpFXz12VxzzKJw_m9TWVLLo' };
  var SPEC = { side: 1600, quality: 0.85, timeoutMs: 120000, max: 5, qualityText: { usable: 'utilizable', limited: 'limitada', unusable: 'no utilizable' } };
  var SAM = { side: 2000, maxBytes: 1400000, pollMs: 2500, maxMs: 240000, prompt: 'teeth', threshold: 0.08, minPct: 0.05, maxPctPano: 5, maxPctOther: 20, maxMasks: 60, dedupeSide: 1024 };
  var STATES = { pending: 'Pendiente', reviewed: 'Marcada como revisada', discarded: 'Marcada como descartada' };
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
  var el = { app: $('app'), drop: $('drop'), change: $('change'), glossary: $('glossary'), pick: $('pick'), file: $('file'), picked: $('picked'), test: $('test'), external: $('external'), start: $('start'), hint: $('hint'), msg: $('msg'), out: $('out'),
    quality: $('quality'), list: $('list'), extra: $('extra'), limits: $('limits'), again: $('again'), pill: $('privacy-pill'), pillText: $('privacy-text'), figure: $('figure'), zoom: $('zoom'), img: $('result-img'), zoomHint: $('zoom-hint'),
    sam: $('sam'), samCancel: $('sam-cancel'), samBlock: $('sam-block'), samNote: $('sam-note'), samToggle: $('sam-toggle'), numToggle: $('num-toggle'), numInfo: $('num-info'), numLine: $('num-line'), picker: $('picker'), svg: $('contours'), specBody: $('spec-body'), specError: $('spec-error') };
  var MODS = document.querySelectorAll('input[name="modality"]');
  function modality() { for (var i = 0; i < MODS.length; i++) if (MODS[i].checked) return MODS[i].value; return 'panoramica'; }
  var SVGNS = 'http://www.w3.org/2000/svg';
  var state = { image: null, url: null, running: false, specBusy: false, token: 0, loading: 0, sent: false, specOk: false, specErr: '',
    sam: { token: 0, running: false, used: false, id: null, ticket: null, contours: null, text: '', shown: true, dim: null, centers: [] },
    // Numeración manual (Nivel 2): los números los pone la persona y viven solo en memoria. Nada de esto se guarda ni se envía.
    num: { on: false, vals: [], picker: null, temp: false, hl: null }, cards: [] };
  function range(a, b) { var r = []; if (a <= b) for (var i = a; i <= b; i++) r.push(i); else for (var j = a; j >= b; j--) r.push(j); return r; }
  // Orden de la arcada como se ve en una radiografía (derecha del paciente a la izquierda de la imagen).
  var PICK = { perm: [[range(18, 11), range(21, 28)], [range(48, 41), range(31, 38)]], temp: [[range(55, 51), range(61, 65)], [range(85, 81), range(71, 75)]] };
  var FDI = {}; [11, 21, 31, 41].forEach(function (b) { range(b, b + 7).forEach(function (n) { FDI[n] = 1; }); }); [51, 61, 71, 81].forEach(function (b) { range(b, b + 4).forEach(function (n) { FDI[n] = 1; }); });
  var PICK_TEXT = 'Elige el número de la pieza (FDI). Lo pones tú: SAM no identifica piezas.';
  var HL_NONE = 'Ninguno de esos números está puesto en un contorno. Si quieres comprobarlo, activa «Numerar contornos (tú)» y numéralos tú, mirando la imagen y no la descripción.';
  // Números FDI válidos que aparecen escritos en el texto (token de 2 dígitos completo). No se expanden rangos: «de 16 a 26» da solo 16 y 26.
  function fdiIn(texts) {
    var t = texts.map(String).join(' \n '), out = [], re = /\d+/g, m;
    while ((m = re.exec(t))) {
      if (m[0].length !== 2 || !FDI[+m[0]]) continue;
      var b = t.slice(0, m.index), a = t.slice(m.index + 2);
      if (/\d[.,]$/.test(b) || /^[.,]\d/.test(a) || /[A-Za-z]$/.test(b) || /\d\s*[×x*]\s*$/i.test(b) || /^\s*[×x*]\s*\d/i.test(a) || /^\s*(%|°|(px|pixel(es)?|píxel(es)?|mm|cm|contornos?|puntos?|zonas?|im[aá]genes?|a[ñn]os?|d[ií]as?|mes(es)?|semanas?|veces)(?![A-Za-zÀ-ÿ]))/i.test(a)) continue;
      var n = +m[0]; if (out.indexOf(n) < 0) out.push(n);
    }
    return out;
  }
  var sentTo = {};
  var supa = null;

  function say(text, tone) { el.msg.textContent = text || ''; if (tone) el.msg.setAttribute('data-tone', tone); else el.msg.removeAttribute('data-tone'); }
  function fail(message, status, before) { var e = new Error(message); e.ours = true; e.status = status; e.before = !!before; return e; }

  function missing() {
    var m = [];
    if (!state.image) m.push('elegir una imagen');
    if (!el.test.checked) m.push('confirmar que es una imagen de prueba');
    if (!el.external.checked) m.push('confirmar que entiendes que se envía a un servicio externo');
    return m;
  }
  function sync() {
    var m = missing();
    el.start.disabled = state.running;
    el.start.textContent = state.running ? 'Analizando…' : el.sam.checked ? 'Describir y dibujar contornos' : 'Describir con IA';
    el.hint.textContent = state.running ? (state.specBusy ? 'Analizando… puede tardar hasta 2 minutos' : 'Esperando a SAM 3… puede tardar hasta 4 minutos') : m.length ? 'Falta: ' + m.join('; ') + '.' : 'Listo';
    el.hint.className = 'hint' + (!state.running && !m.length ? ' ok' : '');
  }
  function markServer() {
    if (state.sent) return;
    el.pill.classList.add('sent'); el.pillText.textContent = 'La imagen se envió al servidor de SMYL y fue rechazada antes de salir hacia servicios externos';
  }
  // Franja de privacidad: una sola para todo lo que puede sacar la imagen (SAM 3 en Replicate y la descripción en Anthropic).
  function markSent(provider) {
    sentTo[provider] = true; state.sent = true; el.pill.classList.add('sent');
    var both = sentTo.replicate && sentTo.anthropic;
    el.pillText.textContent = 'Esta sesión envió una imagen a ' + (both ? 'servicios externos (SAM 3 · Replicate y Claude · Anthropic)' : 'un servicio externo (' + (sentTo.replicate ? 'SAM 3 · Replicate' : 'Claude · Anthropic') + ')');
  }

  function dropImage() { if (state.url) URL.revokeObjectURL(state.url); state.url = null; state.image = null; el.img.removeAttribute('src'); }
  function clearSpec() { state.cards = []; state.num.hl = null; el.quality.textContent = ''; el.list.replaceChildren(); el.extra.replaceChildren(); el.glossary.replaceChildren(); el.limits.replaceChildren(); }
  function clearResult() {
    closeZoom(); clearSpec(); var N = state.num; N.on = false; N.vals = []; N.picker = null; N.temp = false; el.picker.hidden = true; el.svg.replaceChildren(); el.svg.setAttribute('hidden', '');
    var S = state.sam; S.contours = null; S.text = ''; S.used = false; S.shown = true; state.specOk = false; state.specErr = ''; view();
  }
  // Tres estados en una sola pantalla: empty (sin imagen), ready (imagen elegida, aún sin resultado) y result.
  // La descripción y SAM son independientes: el resultado se muestra si alguno de los dos tiene algo que enseñar.
  function view() {
    var S = state.sam, show = !!state.image && (state.specOk || S.contours !== null), wasHidden = el.out.hidden;
    el.app.setAttribute('data-stage', !state.image ? 'empty' : show ? 'result' : 'ready');
    el.out.hidden = !show;
    el.specBody.hidden = !state.specOk; el.specError.hidden = !state.specErr; el.specError.textContent = state.specErr;
    el.samBlock.hidden = !(state.image && S.used); el.samNote.textContent = S.text;
    el.samCancel.hidden = !S.running;
    var n = S.contours ? S.contours.length : 0;
    el.samToggle.hidden = !n; el.samToggle.setAttribute('aria-pressed', String(S.shown));
    if (n && S.shown) el.svg.removeAttribute('hidden'); else el.svg.setAttribute('hidden', '');
    if (!(n && S.shown) && state.num.picker !== null) closePicker(false);
    el.numToggle.hidden = !n; el.numToggle.setAttribute('aria-pressed', String(state.num.on));
    var count = state.num.vals.filter(Boolean).length; el.numInfo.hidden = !(n && (state.num.on || count)); el.numLine.textContent = count + (count === 1 ? ' contorno numerado por ti' : ' contornos numerados por ti');
    paintContours(); zoomHint();
    if (show && wasHidden) el.out.scrollIntoView({ block: 'start' });
  }
  function reset() {
    state.token++; state.loading++; state.running = false; state.specBusy = false; samAbort(); dropImage(); clearResult();
    el.file.value = ''; el.test.checked = false; el.external.checked = false; el.sam.checked = false; MODS[0].checked = true;
    el.picked.textContent = 'Todavía no has elegido ninguna imagen.'; say(''); sync();
  }

  function openZoom(open) {
    el.figure.classList.toggle('big', open);
    el.zoom.setAttribute('aria-label', open ? 'Cerrar la imagen ampliada' : 'Ampliar la imagen');
    zoomHint();
  }
  function zoomHint() {
    var big = el.figure.classList.contains('big'), S = state.sam, lines = big ? 'Imagen de prueba. No es un informe ni un diagnóstico.' + (S.contours && S.contours.length && S.shown ? ' Contornos automáticos de SAM: candidatos que no identifican piezas.' : '') + ' Toca la imagen para cerrarla.' : 'Toca la imagen para ampliarla.';
    el.zoomHint.textContent = lines;
  }
  function closeZoom() { openZoom(false); }
  // Con «Numerar contornos (tú)» activo, tocar la imagen no la amplía (sí se puede cerrar una imagen ya ampliada).
  el.zoom.addEventListener('click', function () { var big = el.figure.classList.contains('big'); if (state.num.on && !big) return; openZoom(!big); });
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    if (state.num.picker !== null) { e.preventDefault(); closePicker(true); return; }
    if (el.figure.classList.contains('big')) { closeZoom(); el.zoom.focus(); }
  });

  el.pick.addEventListener('click', function () { el.file.click(); });
  el.change.addEventListener('click', function () { el.file.click(); });
  el.file.addEventListener('change', function () { var f = el.file.files && el.file.files[0]; el.file.value = ''; if (f) loadFile(f); });
  // Soltar un archivo en el bloque central (escritorio). Fuera de él se ignora para que el navegador no abandone la página.
  function hasFiles(e) { return !!(e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types || [], 'Files') >= 0); }
  document.addEventListener('dragover', function (e) { if (hasFiles(e)) e.preventDefault(); });
  document.addEventListener('drop', function (e) { if (hasFiles(e)) e.preventDefault(); });
  el.drop.addEventListener('dragover', function (e) { if (hasFiles(e)) el.drop.classList.add('over'); });
  el.drop.addEventListener('dragleave', function () { el.drop.classList.remove('over'); });
  el.drop.addEventListener('drop', function (e) { el.drop.classList.remove('over'); var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]; if (f) loadFile(f); });
  function loadFile(f) {
    state.token++; state.running = false; state.specBusy = false; samAbort(); dropImage(); clearResult(); el.test.checked = false; el.external.checked = false; el.sam.checked = false; say('');
    var mine = ++state.loading, url = URL.createObjectURL(f), im = new Image();
    im.onload = function () {
      if (mine !== state.loading) { URL.revokeObjectURL(url); return; }
      state.url = url; state.image = { el: im, w: im.naturalWidth, h: im.naturalHeight }; el.img.src = url;
      el.picked.textContent = 'Imagen lista (' + im.naturalWidth + ' × ' + im.naturalHeight + ' px).'; view(); sync();
    };
    im.onerror = function () {
      URL.revokeObjectURL(url); if (mine !== state.loading) return;
      el.picked.textContent = 'Todavía no has elegido ninguna imagen.'; say('No se pudo abrir ese archivo. Prueba con otra imagen (JPG o PNG).', 'error'); sync();
    };
    im.src = url; sync();
  }
  [el.test, el.external, el.sam].forEach(function (c) { c.addEventListener('change', sync); });

  /* ── Sesión y llamada a la función ── */
  function loadSupabase() {
    if (window.supabase) return Promise.resolve();
    return new Promise(function (resolve, reject) { var sc = document.createElement('script'); sc.src = 'vendor/supabase-js-2.117.3.js'; sc.onload = resolve; sc.onerror = function () { reject(fail('No se pudo comprobar tu sesión. Recarga la página e inténtalo de nuevo.', 0, true)); }; document.head.append(sc); });
  }
  async function accessToken() {
    await loadSupabase();
    if (!supa) supa = window.supabase.createClient(REMOTE.url, REMOTE.key, { auth: { autoRefreshToken: false, detectSessionInUrl: false } });
    var r = await supa.auth.getSession(), session = r && r.data && r.data.session;
    if (!session) throw fail('Inicia sesión en SMYL (en este mismo navegador) y vuelve a intentarlo.', 401, true);
    return session.access_token;
  }
  // Reduce a ≤ 1600 px de lado largo y codifica JPEG calidad 0.85 en un canvas: no viaja el archivo original ni su nombre ni sus metadatos.
  function toBase64(blob) { return new Promise(function (resolve, reject) { var fr = new FileReader(); fr.onload = function () { resolve(String(fr.result).split(',')[1] || ''); }; fr.onerror = function () { reject(fail('No se pudo preparar la imagen.', 0, true)); }; fr.readAsDataURL(blob); }); }
  async function specImage() {
    var img = state.image, k = Math.min(1, SPEC.side / Math.max(img.w, img.h)), c = document.createElement('canvas'); c.width = Math.max(1, Math.round(img.w * k)); c.height = Math.max(1, Math.round(img.h * k));
    c.getContext('2d').drawImage(img.el, 0, 0, c.width, c.height);
    var blob = await new Promise(function (r) { c.toBlob(r, 'image/jpeg', SPEC.quality); });
    if (!blob) throw fail('No se pudo preparar la imagen.', 0, true);
    return await toBase64(blob);
  }
  // Los mensajes de error son nuestros: el texto crudo del servidor no se muestra.
  var HTTP_TEXT = {
    400: 'La imagen no se pudo procesar. Prueba con otra imagen.',
    401: 'Tu sesión no es válida. Inicia sesión en SMYL y vuelve a intentarlo.',
    403: 'Esta cuenta no tiene acceso al piloto.',
    413: 'La imagen es demasiado pesada. Prueba con otra más pequeña.',
    429: 'El servicio está ocupado o se alcanzó el límite por hora. Intenta de nuevo más tarde.',
    503: 'El piloto no está disponible por ahora. Intenta de nuevo más tarde.'
  };
  // Una sola salida de red para las dos funciones; cada una traduce sus errores a texto propio.
  async function post(fn, payload, ms) {
    var token = await accessToken();
    var res = await fetch(REMOTE.url + '/functions/v1/' + fn, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token, apikey: REMOTE.key }, body: JSON.stringify(payload), cache: 'no-store', signal: AbortSignal.timeout(ms) }).catch(function (e) {
      var x = new Error('red'); x.net = true; x.timeout = !!(e && e.name === 'TimeoutError'); throw x;
    });
    var data = null; try { data = await res.json(); } catch (e) { data = null; }
    return { res: res, data: data };
  }
  async function specCall(payload) {
    var r; try { r = await post('radiograph-specialist-pilot', payload, SPEC.timeoutMs); } catch (e) {
      if (e.net) throw fail(e.timeout ? 'El análisis tardó más de 2 minutos y se detuvo. Es posible que la imagen sí haya llegado al servicio. Intenta de nuevo más tarde.' : 'Se perdió la conexión con el servicio. Es posible que la imagen sí haya llegado. Revisa tu internet e inténtalo de nuevo.', 0, false);
      throw e;
    }
    if (!r.res.ok) throw fail(HTTP_TEXT[r.res.status] || 'No se pudo completar el análisis. Es posible que la imagen sí haya llegado al servicio. Intenta de nuevo.', r.res.status, false);
    return r.data || {};
  }

  /* ── SAM 3 (Replicate), opcional: contornos candidatos sobre la imagen. No se envía nada de esto a la IA de descripción ── */
  var SAM_HTTP = {
    400: 'SAM 3 no pudo procesar la imagen.',
    401: 'Tu sesión no es válida. Inicia sesión en SMYL y vuelve a intentarlo.',
    403: 'Esta cuenta no tiene acceso a SAM 3.',
    413: 'La imagen es demasiado pesada para SAM 3.',
    429: 'SAM 3 está ocupado o se alcanzó el límite. Intenta de nuevo más tarde.',
    503: 'SAM 3 no está disponible por ahora. Intenta de nuevo más tarde.'
  };
  async function samCall(action, payload) {
    var r; try { r = await post('radiograph-sam-lab', Object.assign({ action: action }, payload || {}), action === 'start' ? 90000 : 45000); } catch (e) {
      if (e.net) throw fail(e.timeout ? 'SAM 3 no respondió a tiempo.' : 'Se perdió la conexión con SAM 3. Es posible que la imagen sí haya llegado al servicio.', 0, false);
      throw e;
    }
    if (!r.res.ok) throw fail(SAM_HTTP[r.res.status] || 'No se pudo completar SAM 3. Intenta de nuevo.', r.res.status, false);
    return r.data || {};
  }
  // Solo la copia que va a SAM: estira el rango de grises (percentiles 1–99) y realza el contraste local. La imagen original y la que va a la IA no cambian.
  function enhanceContrast(cx, w, h) {
    try {
      var id = cx.getImageData(0, 0, w, h), d = id.data, n = w * h, i, hist = new Uint32Array(256), g = new Uint8Array(n);
      for (i = 0; i < n; i++) { var v = (d[i * 4] * 77 + d[i * 4 + 1] * 150 + d[i * 4 + 2] * 29) >> 8; g[i] = v; hist[v]++; }
      var lo = 0, hi = 255, acc = 0; while (lo < 254 && acc + hist[lo] < n * 0.01) { acc += hist[lo]; lo++; }
      acc = 0; while (hi > lo + 1 && acc + hist[hi] < n * 0.01) { acc += hist[hi]; hi--; }
      var span = Math.max(1, hi - lo), r = Math.max(8, Math.round(Math.min(w, h) / 24)), tmp = new Float32Array(n), blur = new Float32Array(n), x, y, s, k;
      for (y = 0; y < h; y++) { s = 0; for (x = -r; x <= r; x++) s += g[y * w + Math.min(w - 1, Math.max(0, x))]; for (x = 0; x < w; x++) { tmp[y * w + x] = s / (2 * r + 1); s += g[y * w + Math.min(w - 1, x + r + 1)] - g[y * w + Math.max(0, x - r)]; } }
      for (x = 0; x < w; x++) { s = 0; for (y = -r; y <= r; y++) s += tmp[Math.min(h - 1, Math.max(0, y)) * w + x]; for (y = 0; y < h; y++) { blur[y * w + x] = s / (2 * r + 1); s += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x]; } }
      for (i = 0; i < n; i++) { k = (g[i] - lo) * 255 / span; k = k + 0.6 * (g[i] - blur[i]); k = k < 0 ? 0 : k > 255 ? 255 : k; d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = k; }
      cx.putImageData(id, 0, 0); return true;
    } catch (e) { return false; /* si el navegador no deja leer píxeles, se envía la copia sin ajustar */ }
  }
  async function samImage() {
    var img = state.image, k = Math.min(1, SAM.side / Math.max(img.w, img.h)), c = document.createElement('canvas'); c.width = Math.max(1, Math.round(img.w * k)); c.height = Math.max(1, Math.round(img.h * k));
    var cx = c.getContext('2d', { willReadFrequently: true }); cx.drawImage(img.el, 0, 0, c.width, c.height);
    var enhanced = enhanceContrast(cx, c.width, c.height);
    for (var q = 0.9; q >= 0.4; q -= 0.1) { var blob = await new Promise(function (r) { c.toBlob(r, 'image/jpeg', q); }); if (blob && blob.size <= SAM.maxBytes) return { b64: await toBase64(blob), w: c.width, h: c.height, enhanced: enhanced }; }
    throw fail('La imagen es demasiado pesada para SAM 3.', 0, true);
  }
  // Máscara PNG (base64) → matriz 0/1 del tamaño de la imagen enviada. Se decodifica en memoria sobre un Blob local.
  async function decodeMask(b64, w, h) {
    var bytes = Uint8Array.from(atob(b64), function (ch) { return ch.charCodeAt(0); }), bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    var c = document.createElement('canvas'); c.width = w; c.height = h; var x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(bmp, 0, 0, w, h);
    var d = x.getImageData(0, 0, w, h).data, m = new Uint8Array(w * h), n = 0;
    for (var i = 0; i < m.length; i++) if (d[i * 4 + 3] > 127 && d[i * 4] > 127) { m[i] = 1; n++; }
    return n ? m : null;
  }
  function polygonOf(mask, w, h) {
    var seed = null; for (var i = 0; i < mask.length && !seed; i++) if (mask[i]) seed = [i % w, Math.floor(i / w)];
    var poly = C.maskToPolygon(mask, w, h, seed); if (!poly) return null;
    var area = C.polygonArea(poly.pixels);
    return { pixels: poly.pixels, areaPct: area / (w * h) * 100, area: area, cx: poly.pixels.reduce(function (a, q) { return a + q[0]; }, 0) / poly.pixels.length };
  }
  // Quita lo de tamaño poco probable para un diente y los contornos repetidos; ordena de izquierda a derecha (sin numerar piezas).
  function plausibleContours(polys, w, h) {
    var maxPct = modality() === 'panoramica' ? SAM.maxPctPano : SAM.maxPctOther;
    var ok = polys.filter(function (c) { return c.areaPct >= SAM.minPct && c.areaPct <= maxPct; });
    var ws = Math.min(1, SAM.dedupeSide / Math.max(w, h)), lw = Math.max(1, Math.round(w * ws)), lh = Math.max(1, Math.round(h * ws));
    var lows = ok.map(function (c) { return { mask: C.polygonToMask(c.pixels.map(function (q) { return [q[0] * ws, q[1] * ws]; }), lw, lh), area: c.area }; });
    var d = C.dedupeRegionsParts(lows);
    return { list: d.kept.map(function (k) { return ok[k]; }).sort(function (a, b) { return a.cx - b.cx; }).map(function (c) { return c.pixels; }), raw: polys.length, size: polys.length - ok.length, merged: d.merged, repeated: d.repeated };
  }
  function drawContours(list, w, h) {
    el.svg.replaceChildren(); el.svg.setAttribute('viewBox', '0 0 ' + w + ' ' + h); el.svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
    var S = state.sam; S.dim = { w: w, h: h }; S.centers = []; state.num.vals = list.map(function () { return null; });
    list.forEach(function (pts, i) {
      var g = document.createElementNS(SVGNS, 'path'), xs = pts.map(function (q) { return q[0]; }), ys = pts.map(function (q) { return q[1]; });
      g.setAttribute('d', 'M' + pts.map(function (q) { return q[0].toFixed(1) + ',' + q[1].toFixed(1); }).join(' L') + ' Z'); g.setAttribute('class', 'contour'); g.setAttribute('data-i', String(i)); g.setAttribute('vector-effect', 'non-scaling-stroke');
      S.centers.push([(Math.min.apply(null, xs) + Math.max.apply(null, xs)) / 2, (Math.min.apply(null, ys) + Math.max.apply(null, ys)) / 2]); el.svg.append(g);
    });
  }
  /* ── Numeración manual de contornos y resaltado de observaciones ── */
  function hits(i) { var N = state.num, v = N.vals[i]; return !!(N.hl && v && N.hl.nums.indexOf(v) >= 0); }
  function paintContours() {
    var S = state.sam, N = state.num, paths = el.svg.querySelectorAll('path.contour'), total = paths.length, any = false;
    Array.prototype.forEach.call(paths, function (pa, i) {
      var v = N.vals[i], hit = hits(i); any = any || hit;
      pa.classList.toggle('numbered', !!v); pa.classList.toggle('hit', hit);
      if (N.on) { pa.setAttribute('role', 'button'); pa.setAttribute('tabindex', '0'); pa.setAttribute('aria-label', 'Contorno ' + (i + 1) + ' de ' + total + (v ? ', número ' + v + ' puesto por ti' : ', sin número')); pa.setAttribute('aria-haspopup', 'dialog'); pa.setAttribute('aria-expanded', String(N.picker === i)); }
      else ['role', 'tabindex', 'aria-label', 'aria-haspopup', 'aria-expanded'].forEach(function (a) { pa.removeAttribute(a); });
    });
    el.svg.classList.toggle('numbering', N.on); el.svg.classList.toggle('hl', any); el.svg.setAttribute('aria-hidden', N.on && S.shown ? 'false' : 'true');
    Array.prototype.forEach.call(el.svg.querySelectorAll('text'), function (t) { t.remove(); });
    if (!S.dim) return;
    var r = el.svg.getBoundingClientRect(), scale = r.width && r.height ? Math.min(r.width / S.dim.w, r.height / S.dim.h) : 1, fs = Math.max(8, 16 / scale);
    N.vals.forEach(function (v, i) {
      if (!v || !S.centers[i]) return;
      var t = document.createElementNS(SVGNS, 'text'); t.textContent = String(v); t.setAttribute('x', S.centers[i][0].toFixed(1)); t.setAttribute('y', S.centers[i][1].toFixed(1));
      t.setAttribute('font-size', fs.toFixed(1)); t.setAttribute('stroke-width', (fs * 0.22).toFixed(1)); t.setAttribute('class', 'num' + (any && !hits(i) ? ' dim' : '') + (hits(i) ? ' hit' : '')); el.svg.append(t);
    });
  }
  if (typeof ResizeObserver === 'function') new ResizeObserver(function () { paintContours(); }).observe(el.svg);
  function setNumber(i, n) {
    var N = state.num; if (n) N.vals = N.vals.map(function (v, j) { return j !== i && v === n ? null : v; }); N.vals[i] = n || null; view();
  }
  function pathAt(i) { return el.svg.querySelector('path[data-i="' + i + '"]'); }
  function closePicker(back) { var N = state.num, i = N.picker; N.picker = null; el.picker.hidden = true; if (i !== null) { paintContours(); if (back) { var pa = pathAt(i); if (pa) pa.focus(); } } }
  function buildPicker() {
    var N = state.num, box = el.picker; box.replaceChildren();
    var tx = p(box, 'p', PICK_TEXT); tx.id = 'picker-text';
    var bar = document.createElement('div'); bar.className = 'tools'; box.append(bar);
    var tb = document.createElement('button'); tb.type = 'button'; tb.className = 'btn small'; tb.id = 'pk-temp'; tb.textContent = 'Dientes temporales'; tb.setAttribute('aria-pressed', String(N.temp)); bar.append(tb);
    tb.addEventListener('click', function () { N.temp = !N.temp; tb.setAttribute('aria-pressed', String(N.temp)); fillRows(); });
    var rm = document.createElement('button'); rm.type = 'button'; rm.className = 'btn small'; rm.id = 'pk-clear'; rm.textContent = 'Quitar número'; bar.append(rm);
    var rows = document.createElement('div'); rows.className = 'pk-rows'; rows.id = 'pk-rows'; box.append(rows);
    rm.addEventListener('click', function () { var i = N.picker; if (i === null) return; setNumber(i, null); closePicker(true); });
    function fillRows() {
      rows.replaceChildren(); var cur = N.vals[N.picker];
      PICK[N.temp ? 'temp' : 'perm'].forEach(function (row) {
        var r = document.createElement('div'); r.className = 'pk-row';
        row.forEach(function (grp) { var g = document.createElement('div'); g.className = 'pk-grp'; g.setAttribute('data-c', String(grp.length)); grp.forEach(function (n) { var b = document.createElement('button'); b.type = 'button'; b.className = 'pk-n'; b.textContent = String(n); b.setAttribute('data-n', String(n)); b.setAttribute('aria-pressed', String(cur === n)); b.addEventListener('click', function () { var i = N.picker; if (i === null) return; setNumber(i, n); closePicker(true); }); g.append(b); }); r.append(g); });
        rows.append(r);
      });
    }
    box.fillRows = fillRows;
  }
  function openPicker(i) {
    var N = state.num; if (!N.on) return; N.picker = i; N.temp = !!(N.vals[i] && N.vals[i] > 50); el.picker.querySelector('#pk-temp').setAttribute('aria-pressed', String(N.temp)); el.picker.fillRows(); el.picker.hidden = false; paintContours();
    var f = el.picker.querySelector('.pk-n[aria-pressed="true"]') || el.picker.querySelector('.pk-n'); if (f) f.focus();
  }
  buildPicker();
  el.svg.addEventListener('click', function (e) { var pa = e.target.closest && e.target.closest('path.contour'); if (pa && state.num.on) openPicker(+pa.getAttribute('data-i')); });
  el.svg.addEventListener('keydown', function (e) { var pa = e.target.closest && e.target.closest('path.contour'); if (pa && state.num.on && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openPicker(+pa.getAttribute('data-i')); } });
  el.numToggle.addEventListener('click', function () { var N = state.num; N.on = !N.on; if (!N.on) closePicker(false); else state.sam.shown = true; view(); });
  function highlight(card) {
    var N = state.num; state.cards.forEach(function (c) { c.btn.textContent = c.label; c.msg.textContent = ''; });
    N.hl = card ? { card: card, nums: card.nums } : null;
    if (card) {
      card.btn.textContent = 'Quitar resaltado';
      var matched = card.nums.filter(function (n) { return N.vals.indexOf(n) >= 0; }), missing = card.nums.filter(function (n) { return N.vals.indexOf(n) < 0; });
      if (!matched.length) card.msg.textContent = HL_NONE;
      else {
        card.msg.textContent = 'Resaltado: contornos que tú numeraste como ' + matched.join(', ') + '. Solo sigue los números que pusiste tú; no confirma que la descripción corresponda a ese contorno ni señala dónde está lo descrito.' + (missing.length ? ' Sin numerar: ' + missing.join(', ') + '.' : '');
        state.sam.shown = true;
        var r = el.figure.getBoundingClientRect(); if (r.top < 0 || r.bottom > innerHeight) el.figure.scrollIntoView({ behavior: window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'nearest' });
      }
    }
    view();
  }
  function samAbort() {
    var S = state.sam, id = S.id, ticket = S.ticket; S.token++; S.running = false; S.id = null; S.ticket = null;
    if (id) samCall('cancel', { predictionId: id, ticket: ticket }).catch(function () {});
  }
  async function samTask(flags) {
    var S = state.sam, sm = ++S.token, pre = false; S.running = true; S.contours = null; S.shown = true; S.text = 'Preparando la imagen para SAM 3…'; view();
    try {
      var prepared = await samImage(); if (sm !== S.token) return;
      S.text = 'Enviando la imagen a SAM 3…'; view();
      var started = await samCall('start', { confirm: true, mime: 'image/jpeg', imageBase64: prepared.b64, prompt: SAM.prompt, threshold: SAM.threshold });
      markSent('replicate'); flags.left = true;
      var id = started.predictionId, ticket = started.ticket;
      if (sm !== S.token) { if (id) samCall('cancel', { predictionId: id, ticket: ticket }).catch(function () {}); return; }
      if (!id) throw fail('La respuesta de SAM 3 no tuvo el formato esperado. Intenta de nuevo.', 0, false);
      S.id = id; S.ticket = ticket;
      var t0 = Date.now(), result = null;
      while (sm === S.token && Date.now() - t0 < SAM.maxMs) {
        S.text = 'SAM 3 está procesando… ' + Math.round((Date.now() - t0) / 1000) + ' s'; view();
        await new Promise(function (ok) { setTimeout(ok, SAM.pollMs); }); if (sm !== S.token) return;
        var st = await samCall('status', { predictionId: id, ticket: ticket });
        if (st.status === 'succeeded') { result = st; break; }
        if (st.status === 'failed') throw fail('SAM 3 no pudo procesar la imagen.', 0, false);
        if (st.status === 'canceled') throw fail('SAM 3 se canceló.', 0, false);
      }
      if (sm !== S.token) return;
      if (!result) throw fail('SAM 3 tardó demasiado y se canceló. Es posible que la imagen sí haya llegado al servicio.', 0, false);
      if (!Array.isArray(result.masks)) throw fail('La respuesta de SAM 3 no tuvo el formato esperado. Intenta de nuevo.', 0, false);
      var polys = [];
      try {
        var masks = result.masks.slice(0, SAM.maxMasks);
        for (var i = 0; i < masks.length; i++) { var mk = await decodeMask(String(masks[i] && masks[i].png || ''), prepared.w, prepared.h); if (sm !== S.token) return; var poly = mk && polygonOf(mk, prepared.w, prepared.h); if (poly) polys.push(poly); }
        var res = plausibleContours(polys, prepared.w, prepared.h), kept = res.list;
      } catch (e) { throw fail('No se pudieron leer los contornos de SAM 3. Intenta de nuevo.', 0, false); }
      drawContours(kept, prepared.w, prepared.h);
      S.contours = kept;
      var adj = prepared.enhanced ? ' Para SAM se ajustó el contraste de una copia; la imagen que ves y la que va a la IA no cambiaron.' : '', detail = adj + ((res.size || res.merged || res.repeated) ? ' Recibidos: ' + res.raw + '. Descartados por tamaño poco probable: ' + res.size + '. Contornos grandes que abarcaban otros menores (se quitó el grande y se conservaron los menores): ' + res.merged + '. Repetidos: ' + res.repeated + '.' : '');
      S.text = kept.length ? 'SAM dibujó ' + kept.length + (kept.length === 1 ? ' contorno candidato' : ' contornos candidatos') + '. No es un conteo de piezas: SAM no numera ni identifica dientes, puede dejar dientes fuera o incluir otras zonas, y una zona sin contorno no significa que falte una pieza. Revísalos en la imagen.' + detail : 'SAM no dibujó contornos en esta imagen. Esto no indica nada sobre las piezas.' + adj;
    } catch (error) {
      if (sm !== S.token) return;
      pre = !!error.before;
      var serverOnly = !pre && (error.status === 400 || error.status === 401 || error.status === 403 || error.status === 413 || error.status === 503);
      if (!pre) { flags.left = true; if (serverOnly) markServer(); else markSent('replicate'); }
      S.text = error.ours ? error.message : 'No se pudo completar SAM 3. Intenta de nuevo.'; S.contours = null;
      if (S.id) { samCall('cancel', { predictionId: S.id, ticket: S.ticket }).catch(function () {}); }
    } finally { if (sm === S.token) { S.running = false; S.id = null; S.ticket = null; view(); sync(); } }
  }
  el.samCancel.addEventListener('click', function () { samAbort(); state.sam.text = 'SAM 3 se canceló.'; view(); sync(); });
  el.samToggle.addEventListener('click', function () { state.sam.shown = !state.sam.shown; view(); });

  /* ── Resultado ── */
  function p(parent, tag, text, cls) { var n = document.createElement(tag); if (cls) n.className = cls; n.textContent = text; parent.append(n); return n; }
  function labelled(parent, label, text) { var d = document.createElement('p'), b = document.createElement('b'); b.textContent = label + ' '; d.append(b, document.createTextNode(String(text))); parent.append(d); }
  function fold(t) { return String(t).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase(); }
  function glossaryFor(texts) {
    var hay = ' ' + fold(texts.join(' \n ')); // raíz al inicio de palabra: «apical» no coincide dentro de «periapical»
    return SPEC_GLOSSARY.filter(function (g) { return g.keys.some(function (k) { return new RegExp('[^a-z]' + k).test(hay); }); });
  }
  // Las marcas viven solo en la memoria de la página: no se guardan.
  function signal(o) {
    var li = document.createElement('li'), st = 'pending'; li.className = 'point';
    p(li, 'h3', String(o.location || '') || 'Ubicación no indicada');
    labelled(li, 'Qué se ve:', o.seen || ''); labelled(li, 'Qué revisar tú:', o.toConfirm || '');
    var row = document.createElement('div'), label = document.createElement('span'); row.className = 'row'; label.className = 'state'; label.setAttribute('data-spec-state', '');
    var rev = document.createElement('button'), dis = document.createElement('button'); [rev, dis].forEach(function (b) { b.type = 'button'; b.className = 'btn small'; }); rev.textContent = 'Ya la revisé'; dis.textContent = 'Descartar';
    function paint() { label.textContent = STATES[st]; rev.setAttribute('aria-pressed', String(st === 'reviewed')); dis.setAttribute('aria-pressed', String(st === 'discarded')); li.style.opacity = st === 'discarded' ? '0.55' : ''; }
    rev.addEventListener('click', function () { st = st === 'reviewed' ? 'pending' : 'reviewed'; paint(); });
    dis.addEventListener('click', function () { st = st === 'discarded' ? 'pending' : 'discarded'; paint(); });
    paint(); row.append(rev, dis, label); li.append(row);
    var nums = fdiIn([o.location || '', o.seen || '', o.toConfirm || '']);
    if (nums.length) {
      var vrow = document.createElement('div'), vb = document.createElement('button'), vm = document.createElement('span'), card = { nums: nums, btn: vb, msg: vm, label: 'Resaltar mis números (' + nums.join(', ') + ')' };
      vrow.className = 'row'; vb.type = 'button'; vb.className = 'btn small'; vb.textContent = card.label; vm.className = 'hlmsg'; vm.setAttribute('role', 'status'); vm.setAttribute('aria-live', 'polite');
      vb.addEventListener('click', function () { highlight(state.num.hl && state.num.hl.card === card ? null : card); });
      state.cards.push(card); vrow.append(vb, vm); li.append(vrow);
    }
    return li;
  }
  function render(data) {
    var all = Array.isArray(data.observations) ? data.observations.slice(0, 10) : null, lims = Array.isArray(data.limitations) ? data.limitations.slice(0, 6) : null;
    if (data.ok !== true || !all || !lims || !SPEC.qualityText[data.imageQuality]) throw fail('La respuesta del servicio no tuvo el formato esperado. Intenta de nuevo.', 0, false);
    var obs = all.slice(0, SPEC.max);
    clearSpec(); state.specOk = true; state.specErr = '';
    el.quality.textContent = 'Calidad de la imagen: ' + SPEC.qualityText[data.imageQuality] + (data.qualityNote ? '. ' + String(data.qualityNote) : '.');
    obs.forEach(function (o) { el.list.append(signal(o)); });
    if (!obs.length) { var le = document.createElement('li'); le.className = 'point'; p(le, 'p', 'Sin puntos para mostrar. Esto no significa que no haya nada: revisa la imagen y los límites.'); el.list.append(le); }
    if (all.length > SPEC.max) p(el.extra, 'p', 'Se muestran ' + SPEC.max + ' de ' + all.length + ' puntos; los otros ' + (all.length - SPEC.max) + ' no aparecen aquí y no se revisaron.');
    if (obs.length) p(el.extra, 'p', 'Estas marcas son solo para tu revisión en pantalla: no se guardan.');
    var texts = []; if (data.qualityNote) texts.push(String(data.qualityNote));
    obs.forEach(function (o) { texts.push(String(o.location || ''), String(o.seen || ''), String(o.toConfirm || '')); }); lims.forEach(function (l) { texts.push(String(l)); });
    var terms = glossaryFor(texts);
    if (terms.length) {
      var det = document.createElement('details'), sum = document.createElement('summary'), dl = document.createElement('dl'); sum.textContent = '¿Qué significan estas palabras?'; det.append(sum, dl);
      terms.forEach(function (g) { p(dl, 'dt', g.term); p(dl, 'dd', g.def); });
      el.glossary.append(det);
    }
    p(el.limits, 'li', 'Es una descripción automática de una sola imagen y puede equivocarse.');
    lims.forEach(function (l) { p(el.limits, 'li', String(l)); });
    el.zoom.setAttribute('aria-label', 'Ampliar la imagen'); view();
  }

  // Descripción por IA (Anthropic). Nunca lanza: sus errores quedan en su propio sitio y no tocan lo de SAM.
  async function specTask(mine, flags) {
    var pre = false;
    try {
      var b64 = await specImage(); if (mine !== state.token) return;
      var data = await specCall({ modality: modality(), imageBase64: b64, mime: 'image/jpeg', testImageConfirmed: true });
      flags.left = true; markSent('anthropic'); if (mine !== state.token) return;
      if (data.ok === false && data.code === 'output_rejected') { var t = 'La descripción no pasó las reglas de lenguaje del piloto y no se muestra. Si lo intentas otra vez, la imagen se envía de nuevo.'; say(t, 'warn'); state.specErr = t; view(); return; }
      render(data); say('Descripción lista. Revisa los puntos en la imagen original.', '');
    } catch (error) {
      // La franja ámbar solo si la imagen pudo salir: un rechazo previo (sesión, permisos, tamaño, piloto no disponible) no cuenta.
      pre = !!error.before; var serverOnly = !pre && (error.status === 400 || error.status === 401 || error.status === 403 || error.status === 413 || error.status === 503);
      if (mine === state.token) {
        if (!pre) { flags.left = true; if (serverOnly) markServer(); else markSent('anthropic'); }
        var msg = error.message || 'No se pudo completar el análisis. Intenta de nuevo.'; state.specOk = false; clearSpec(); say(msg, 'error'); state.specErr = msg; view();
      }
    } finally { if (mine === state.token) { state.specBusy = false; sync(); } }
  }
  async function run() {
    if (state.running) return;
    var m = missing(); if (m.length) { say('Antes de describir: ' + m.join('; ') + '.', 'warn'); return; }
    var useSam = el.sam.checked, mine = ++state.token, flags = { left: false };
    state.running = true; state.specBusy = true; clearResult(); state.sam.used = useSam; say(''); sync();
    var jobs = [specTask(mine, flags)]; if (useSam) jobs.push(samTask(flags));
    try { await Promise.all(jobs); } finally {
      if (mine === state.token) { state.running = false; state.specBusy = false; if (flags.left) { el.test.checked = false; el.external.checked = false; el.sam.checked = false; } sync(); }
    }
  }
  el.start.addEventListener('click', run);
  el.again.addEventListener('click', function () { reset(); window.scrollTo(0, 0); el.pick.focus(); });
  sync();
})();
