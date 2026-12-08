/* Voz de MILA en las conversaciones en tiempo real (entrevista del celular): el texto que va diciendo MILA llega por pedazos,
 * se corta en frases y cada frase se convierte en audio (ElevenLabs, vía la función del servidor) y se reproduce EN ORDEN.
 * No conoce claves ni al proveedor: recibe `fetchAudio(texto, signal, { prev, next }) -> Promise<Blob>` (prev/next = frases vecinas, para que la entonación continúe) de quien lo usa. Si una frase falla, esa frase se dice con la voz del navegador:
 * la entrevista nunca queda muda. cancel() corta lo que suena y descarta lo pendiente (interrupción del paciente). */
(function (root) {
  'use strict';
  var MAX_CHARS = 380, MIN_FIRST = 18, PREFETCH = 2, FIRST_BYTE_MS = 10000, CHUNK_MAX = 220, CHUNK_SEND = 140, OFF_MS = 10 * 60 * 1000, QUOTA_OFF_MS = 30 * 1000, DUCK_VOLUME = 0.25;
  var SILENCE = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=';

  function browserTts() { return typeof root.speechSynthesis !== 'undefined' && typeof root.SpeechSynthesisUtterance !== 'undefined'; }

  /** Corta `buffer` en frases completas. Devuelve { frases: [...], resto }. Con `final` todo el texto sale como frases. */
  function cortar(buffer, final) {
    var frases = [], t = String(buffer == null ? '' : buffer), re = /[.!?…]+["')\]]*(\s+|$)|\n+/g, ini = 0, m;
    while ((m = re.exec(t))) {
      var fin = m.index + m[0].length, trozo = t.slice(ini, fin).replace(/\s+/g, ' ').trim();
      // Los fragmentos muy cortos («Sí.», «Claro.») se unen con lo que sigue para que no suene entrecortado.
      if (trozo.length >= MIN_FIRST || !t.slice(fin).trim()) { if (trozo) frases.push(trozo); ini = fin; }
      if (m[0].length === 0) re.lastIndex++;
    }
    var resto = t.slice(ini);
    // Un trozo larguísimo sin punto se parte en la última coma o espacio para no esperar a que termine.
    while (resto.length > MAX_CHARS) {
      var corte = Math.max(resto.lastIndexOf(', ', MAX_CHARS), resto.lastIndexOf(' ', MAX_CHARS));
      if (corte < MAX_CHARS * 0.4) corte = MAX_CHARS;
      frases.push(resto.slice(0, corte + 1).replace(/\s+/g, ' ').trim()); resto = resto.slice(corte + 1);
    }
    if (final) { var r = resto.replace(/\s+/g, ' ').trim(); if (r) frases.push(r); resto = ''; }
    return { frases: frases.filter(Boolean), resto: resto };
  }

  /**
   * opciones: fetchAudio(texto, signal, { prev, next }) -> Promise<Blob> (rechaza con { code } si falla), onspeaking(bool), onerror(code, detalle), browserVoice() -> SpeechSynthesisVoice|null (opcional: si existe, el respaldo del navegador usa SOLO esa voz y, si devuelve null, no habla).
   * Devuelve { push(delta), flush(), cancel(), unlock(), idle(), speaking(), destroy() }.
   */
  function create(opts) {
    opts = opts || {};
    // Dos elementos de audio que se alternan: mientras suena uno, el siguiente trozo se precarga en el otro (sin hueco entre trozos).
    var slots = [new Audio(), new Audio()], ultimo = 1;
    slots.forEach(function (a) { a.setAttribute('playsinline', ''); a.preload = 'auto'; });
    // pend = frases ya cortadas que esperan juntarse en un trozo; la PRIMERA frase de cada respuesta sale sola para empezar rápido.
    var gen = 0, buffer = '', cola = [], pend = [], primeraEnviada = false, ultimoTexto = '', tocando = false, offUntil = 0, vivo = true, hablando = false, enVuelo = 0;
    // Lo que la persona ya escuchó de la respuesta en curso (trozos terminados) y el trozo que suena ahora; sirve para retomar tras una interrupción.
    var dichas = [], actual = '', bajo = false;

    function setHablando(v) { if (hablando === v) return; hablando = v; if (opts.onspeaking) { try { opts.onspeaking(v); } catch (e) { /* quien escucha maneja sus errores */ } } }
    function limpiarEl(el) {
      el.onended = el.onerror = el.onplay = null;
      try { el.pause(); el.removeAttribute('src'); el.load(); } catch (e) { /* sin audio */ }
    }
    function limpiarAudio() { slots.forEach(limpiarEl); cola.forEach(function (it) { it.el = null; }); }
    function quitarBlobs() { cola.forEach(function (it) { if (it.abort) { try { it.abort.abort(); } catch (e) { /* ya terminó */ } } if (it.url) { try { URL.revokeObjectURL(it.url); } catch (e) { /* sin url */ } it.url = ''; } }); }

    function pedir(it, mi, intento) {
      if (!intento) { if (it.estado !== 'nuevo') return; it.estado = 'pidiendo'; enVuelo++; }
      var ctl = typeof AbortController === 'function' ? new AbortController() : null; it.abort = ctl;
      var timer = setTimeout(function () { if (ctl) { try { ctl.abort(); } catch (e) { /* ya terminó */ } } }, FIRST_BYTE_MS);
      var idx = cola.indexOf(it), sig = idx >= 0 && cola[idx + 1] ? cola[idx + 1].texto : '';
      var p; try { p = Promise.resolve(opts.fetchAudio(it.texto, ctl ? ctl.signal : undefined, { prev: it.prev || '', next: sig })); } catch (e) { p = Promise.reject(e); }
      p.then(function (blob) {
        clearTimeout(timer); if (mi !== gen) return; enVuelo--;
        if (!blob || typeof blob.size !== 'number' || blob.size < 200) { it.estado = 'fallo'; } else { it.url = URL.createObjectURL(blob); it.estado = 'listo'; }
        avanzar(); precargar(); prefetch();
      }, function (error) {
        clearTimeout(timer); if (mi !== gen) return;
        var code = error && error.code ? String(error.code) : 'red';
        // Un fallo de red o de espera se reintenta UNA vez antes de caer a la voz del navegador.
        if (!intento && !/^(tts_not_configured|tts_provider_quota|tts_not_active|tts_quota)$/.test(code) && Date.now() >= offUntil) { pedir(it, mi, 1); return; }
        enVuelo--;
        // Sin configurar / sin cupo: no se insiste con ElevenLabs por un rato (se usa la voz del navegador).
        if (/^(tts_not_configured|tts_provider_quota|tts_not_active)$/.test(code)) offUntil = Date.now() + OFF_MS;
        else if (code === 'tts_quota') offUntil = Date.now() + QUOTA_OFF_MS; // puede ser una ráfaga pasajera: pausa corta
        try { if (root.console && root.console.info) root.console.info('[MILA voz] frase con la voz del navegador:', code, error && error.detalle ? String(error.detalle).slice(0, 40) : ''); } catch (e2) { /* sin consola */ }
        if (opts.onerror) { try { opts.onerror(code, error && error.detalle ? String(error.detalle).slice(0, 40) : ''); } catch (e3) { /* idem */ } }
        it.estado = 'fallo'; avanzar(); prefetch();
      });
    }
    // Mientras suena el trozo actual, el siguiente (si ya llegó) se carga en el otro elemento de audio.
    function precargar() {
      if (!tocando || !cola[1]) return;
      var it = cola[1];
      if (it.estado !== 'listo' || !it.url || it.el) return;
      var actual = cola[0].el, el = actual === slots[0] ? slots[1] : slots[0];
      try { el.src = it.url; if (typeof el.load === 'function') el.load(); it.el = el; } catch (e) { it.el = null; }
    }
    function prefetch() {
      var mi = gen;
      for (var i = 0; i < cola.length && enVuelo < PREFETCH; i++) { if (cola[i].estado === 'nuevo') { if (Date.now() < offUntil) cola[i].estado = 'fallo'; else pedir(cola[i], mi); } }
    }
    function terminarFrase(mi) { if (mi !== gen) return; var h = cola.shift(); if (h && h.texto) dichas.push(h.texto); actual = ''; if (h && h.url) { try { URL.revokeObjectURL(h.url); } catch (e) { /* sin url */ } h.url = ''; } tocando = false; soltar(false); avanzar(); }
    function avanzar() {
      if (!vivo || tocando) return;
      var it = cola[0];
      if (!it) { setHablando(false); return; }
      if (it.estado === 'nuevo') { prefetch(); if (cola[0].estado === 'nuevo') return; it = cola[0]; }
      if (it.estado === 'pidiendo') return; // aún no llega: se reanuda cuando llegue
      var mi = gen; tocando = true; actual = it.texto;
      if (it.estado === 'listo' && it.url) {
        var el = it.el || slots[1 - ultimo]; ultimo = el === slots[0] ? 0 : 1; volumen(el);
        el.onplay = function () { if (mi === gen) setHablando(true); };
        el.onended = function () { if (it.url) { try { URL.revokeObjectURL(it.url); } catch (e) { /* sin url */ } it.url = ''; } terminarFrase(mi); };
        el.onerror = function () { if (mi !== gen) return; hablarConNavegador(it, mi); };
        if (!it.el) el.src = it.url; // si ya estaba precargado no se vuelve a asignar (evita el hueco)
        it.el = el;
        var p; try { p = el.play(); } catch (e) { hablarConNavegador(it, mi); return; }
        if (p && typeof p.catch === 'function') p.catch(function () { if (mi === gen) hablarConNavegador(it, mi); });
        precargar(); soltar(false);
        return;
      }
      hablarConNavegador(it, mi);
      soltar(false);
    }
    function hablarConNavegador(it, mi) {
      if (mi !== gen) return;
      limpiarAudio(); // también descarta lo precargado: se vuelve a asignar cuando le toque
      if (!browserTts()) { terminarFrase(mi); return; }
      // Con opts.browserVoice solo se habla con la voz que esa función devuelva (p. ej. una voz LOCAL); sin voz, la frase termina en silencio.
      var bv = null;
      if (opts.browserVoice) { try { bv = opts.browserVoice(); } catch (e0) { bv = null; } if (!bv) { terminarFrase(mi); return; } }
      try {
        var u = new root.SpeechSynthesisUtterance(it.texto); u.lang = 'es-MX';
        if (bv) { u.voice = bv; u.lang = bv.lang || 'es-MX'; }
        u.onstart = function () { if (mi === gen) setHablando(true); };
        u.onend = u.onerror = function () { terminarFrase(mi); };
        root.speechSynthesis.cancel(); root.speechSynthesis.speak(u);
      } catch (e) { terminarFrase(mi); }
    }
    function volumen(el) { try { el.volume = bajo ? DUCK_VOLUME : 1; } catch (e) { /* iOS no deja cambiar el volumen: se ignora */ } }
    function encolar(frases) {
      frases.forEach(function (f) { if (f) { var t = f.slice(0, MAX_CHARS); cola.push({ texto: t, prev: ultimoTexto, estado: 'nuevo', url: '', abort: null, el: null }); ultimoTexto = t; } });
      prefetch(); avanzar();
    }
    function largoPend() { var n = 0; pend.forEach(function (f) { n += f.length + 1; }); return n; }
    /** Junta las frases pendientes en trozos de hasta CHUNK_MAX. Salen con `todo` (fin de respuesta), al pasar CHUNK_SEND, o si la cola está por vaciarse (para no quedarse callada). */
    function soltar(todo) {
      var mi = gen;
      while (vivo && mi === gen && pend.length && (todo || largoPend() >= CHUNK_SEND || cola.length === 0 || (cola.length === 1 && tocando))) {
        var trozo = pend.shift();
        while (pend.length && trozo.length + 1 + pend[0].length <= CHUNK_MAX) trozo += ' ' + pend.shift();
        encolar([trozo]);
      }
    }
    function recibir(frases) {
      frases.forEach(function (f) { if (!primeraEnviada) { primeraEnviada = true; encolar([f]); } else pend.push(f); });
      soltar(false);
    }

    return {
      /** Recibe un pedazo del texto de MILA (delta). Dice las frases completas en cuanto se forman. */
      push: function (delta) { if (!vivo || !delta) return; buffer += String(delta); var r = cortar(buffer, false); buffer = r.resto; if (r.frases.length) recibir(r.frases); },
      /** Fin de la respuesta: dice lo que quede en el búfer. */
      flush: function () { if (!vivo) return; var r = cortar(buffer, true); buffer = ''; if (r.frases.length) recibir(r.frases); soltar(true); primeraEnviada = false; },
      /** El paciente interrumpe (o se cierra): corta lo que suena y descarta lo pendiente. No se llama a nadie al terminar. */
      cancel: function () { gen++; buffer = ''; pend = []; primeraEnviada = false; ultimoTexto = ''; quitarBlobs(); cola = []; tocando = false; enVuelo = 0; limpiarAudio(); bajo = false; slots.forEach(volumen); if (browserTts()) { try { root.speechSynthesis.cancel(); } catch (e) { /* sin voz */ } } setHablando(false); },
      /** Lo que la persona alcanzó a oír de la respuesta en curso: { said: trozos terminados, current: trozo que sonaba (pudo oírse a medias) }. cancel() lo conserva. */
      heard: function () { return { said: dichas.join(' '), current: actual }; },
      /** Nueva respuesta de MILA: se empieza a contar de cero lo escuchado. */
      resetHeard: function () { dichas = []; actual = ''; },
      /** La persona empezó a hablar encima: se baja el volumen (true) hasta saber si es una interrupción; false lo regresa. En iOS no tiene efecto. */
      duck: function (on) { bajo = !!on; slots.forEach(volumen); },
      /** Debe llamarse dentro de un toque del usuario (iOS/Safari bloquean audio sin él): deja el elemento de audio habilitado para las frases siguientes. */
      unlock: function () { slots.forEach(function (a) { try { a.src = SILENCE; var p = a.play(); if (p && p.catch) p.catch(function () { /* sin permiso aún */ }); } catch (e) { /* sin audio */ } }); },
      /** ¿No hay nada por decir ni diciéndose? */
      idle: function () { return !buffer && !pend.length && !cola.length && !tocando; },
      speaking: function () { return hablando; },
      destroy: function () { this.cancel(); vivo = false; }
    };
  }

  root.SmylMilaRtVoice = Object.freeze({ create: create, cortar: cortar });
})(typeof window !== 'undefined' ? window : globalThis);
