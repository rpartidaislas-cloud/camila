// Descripción de radiografías con IA (piloto cerrado): página simple para la persona que revisa.
// Solo imágenes de PRUEBA. Nada se guarda: ni en el navegador ni en el servidor desde esta página. Todo texto del servidor entra con textContent.
(function () {
  'use strict';
  function $(id) { return document.getElementById(id); }
  var REMOTE = { url: 'https://rpxshsiwoxdbuevjjpfw.supabase.co', key: 'sb_publishable_2YmASbqlTpFXz12VxzzKJw_m9TWVLLo' };
  var SPEC = { side: 1600, quality: 0.85, timeoutMs: 120000, max: 5, qualityText: { usable: 'utilizable', limited: 'limitada', unusable: 'no utilizable' } };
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
  var el = { pick: $('pick'), file: $('file'), picked: $('picked'), modality: $('modality'), test: $('test'), external: $('external'), start: $('start'), hint: $('hint'), msg: $('msg'), out: $('out'),
    quality: $('quality'), list: $('list'), extra: $('extra'), limits: $('limits'), again: $('again'), pill: $('privacy-pill'), pillText: $('privacy-text'), figure: $('figure'), zoom: $('zoom'), img: $('result-img'), zoomHint: $('zoom-hint') };
  var state = { image: null, url: null, running: false, token: 0, loading: 0, sent: false };
  var supa = null;

  function say(text, tone) { el.msg.textContent = text || ''; if (tone) el.msg.setAttribute('data-tone', tone); else el.msg.removeAttribute('data-tone'); }
  function fail(message, status, before) { var e = new Error(message); e.status = status; e.before = !!before; return e; }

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
    el.start.textContent = state.running ? 'Analizando…' : 'Describir con IA';
    el.hint.textContent = state.running ? 'Analizando… puede tardar hasta 2 minutos' : m.length ? 'Falta: ' + m.join('; ') + '.' : 'Listo';
    el.hint.className = 'hint' + (!state.running && !m.length ? ' ok' : '');
  }
  function markServer() {
    if (state.sent) return;
    el.pill.classList.add('sent'); el.pillText.textContent = 'La imagen se envió al servidor de SMYL y fue rechazada antes de llegar al servicio externo';
  }
  function markSent() {
    state.sent = true; el.pill.classList.add('sent');
    el.pillText.textContent = 'Esta sesión envió una imagen a un servicio externo (Anthropic)';
  }

  function dropImage() { if (state.url) URL.revokeObjectURL(state.url); state.url = null; state.image = null; el.img.removeAttribute('src'); }
  function clearResult() { el.out.hidden = true; closeZoom(); el.quality.textContent = ''; el.list.replaceChildren(); el.extra.replaceChildren(); el.limits.replaceChildren(); }
  function reset() {
    state.token++; state.loading++; state.running = false; dropImage(); clearResult();
    el.file.value = ''; el.test.checked = false; el.external.checked = false; el.modality.value = 'panoramica';
    el.picked.textContent = 'Todavía no has elegido ninguna imagen.'; say(''); sync();
  }

  function openZoom(open) {
    el.figure.classList.toggle('big', open);
    el.zoom.setAttribute('aria-label', open ? 'Cerrar la imagen ampliada' : 'Ampliar la imagen');
    el.zoomHint.textContent = open ? 'Imagen de prueba. Toca la imagen para cerrarla.' : 'Toca la imagen para ampliarla.';
  }
  function closeZoom() { openZoom(false); }
  el.zoom.addEventListener('click', function () { openZoom(!el.figure.classList.contains('big')); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && el.figure.classList.contains('big')) { closeZoom(); el.zoom.focus(); } });

  el.pick.addEventListener('click', function () { el.file.click(); });
  el.file.addEventListener('change', function () {
    var f = el.file.files && el.file.files[0]; if (!f) return;
    state.token++; state.running = false; dropImage(); clearResult(); el.test.checked = false; el.external.checked = false; say('');
    var mine = ++state.loading, url = URL.createObjectURL(f), im = new Image();
    im.onload = function () {
      if (mine !== state.loading) { URL.revokeObjectURL(url); return; }
      state.url = url; state.image = { el: im, w: im.naturalWidth, h: im.naturalHeight }; el.img.src = url;
      el.picked.textContent = 'Imagen lista (' + im.naturalWidth + ' × ' + im.naturalHeight + ' px).'; sync();
    };
    im.onerror = function () {
      URL.revokeObjectURL(url); if (mine !== state.loading) return;
      el.picked.textContent = 'Todavía no has elegido ninguna imagen.'; say('No se pudo abrir ese archivo. Prueba con otra imagen (JPG o PNG).', 'error'); sync();
    };
    im.src = url; sync();
  });
  [el.test, el.external].forEach(function (c) { c.addEventListener('change', sync); });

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
  async function specCall(payload) {
    var token = await accessToken();
    var res = await fetch(REMOTE.url + '/functions/v1/radiograph-specialist-pilot', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token, apikey: REMOTE.key }, body: JSON.stringify(payload), cache: 'no-store', signal: AbortSignal.timeout(SPEC.timeoutMs) }).catch(function (e) {
      throw fail(e && e.name === 'TimeoutError' ? 'El análisis tardó más de 2 minutos y se detuvo. Es posible que la imagen sí haya llegado al servicio. Intenta de nuevo más tarde.' : 'Se perdió la conexión con el servicio. Es posible que la imagen sí haya llegado. Revisa tu internet e inténtalo de nuevo.', 0, false);
    });
    var data = null; try { data = await res.json(); } catch (e) { data = null; }
    if (!res.ok) throw fail(HTTP_TEXT[res.status] || 'No se pudo completar el análisis. Es posible que la imagen sí haya llegado al servicio. Intenta de nuevo.', res.status, false);
    return data || {};
  }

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
    paint(); row.append(rev, dis, label); li.append(row); return li;
  }
  function render(data) {
    var all = Array.isArray(data.observations) ? data.observations.slice(0, 10) : null, lims = Array.isArray(data.limitations) ? data.limitations.slice(0, 6) : null;
    if (data.ok !== true || !all || !lims || !SPEC.qualityText[data.imageQuality]) throw fail('La respuesta del servicio no tuvo el formato esperado. Intenta de nuevo.', 0, false);
    var obs = all.slice(0, SPEC.max);
    clearResult(); el.out.hidden = false;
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
      el.extra.append(det);
    }
    p(el.limits, 'li', 'Es una descripción automática de una sola imagen y puede equivocarse.');
    lims.forEach(function (l) { p(el.limits, 'li', String(l)); });
    el.zoom.setAttribute('aria-label', 'Ampliar la imagen');
  }

  async function run() {
    if (state.running) return;
    var m = missing(); if (m.length) { say('Antes de describir: ' + m.join('; ') + '.', 'warn'); return; }
    var mine = ++state.token, started = false, pre = false; state.running = true; clearResult(); say(''); sync();
    try {
      var b64 = await specImage(); if (mine !== state.token) return;
      started = true;
      var data = await specCall({ modality: el.modality.value, imageBase64: b64, mime: 'image/jpeg', testImageConfirmed: true });
      markSent(); if (mine !== state.token) return;
      if (data.ok === false && data.code === 'output_rejected') { say('La descripción no pasó las reglas de lenguaje del piloto y no se muestra. Si lo intentas otra vez, la imagen se envía de nuevo.', 'warn'); return; }
      render(data); say('Descripción lista. Revisa los puntos en la imagen original.', '');
      el.out.scrollIntoView({ block: 'start' });
    } catch (error) {
      // La franja ámbar solo si la imagen pudo salir: un rechazo previo (sesión, permisos, tamaño, piloto no disponible) no cuenta.
      pre = !!error.before; var serverOnly = !pre && (error.status === 400 || error.status === 401 || error.status === 403 || error.status === 413 || error.status === 503);
      if (mine === state.token) { if (!pre) { if (serverOnly) markServer(); else markSent(); } clearResult(); say(error.message || 'No se pudo completar el análisis. Intenta de nuevo.', 'error'); }
    } finally { if (mine === state.token) { state.running = false; if (started && !pre) { el.test.checked = false; el.external.checked = false; } sync(); } }
  }
  el.start.addEventListener('click', run);
  el.again.addEventListener('click', function () { reset(); window.scrollTo(0, 0); el.pick.focus(); });
  sync();
})();
