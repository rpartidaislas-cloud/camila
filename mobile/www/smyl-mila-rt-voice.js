/* Voz de MILA en las conversaciones en tiempo real (entrevista del celular): el texto que va diciendo MILA llega por pedazos,
 * se corta en frases y cada frase se convierte en audio (ElevenLabs, vía la función del servidor) y se reproduce EN ORDEN.
 * No conoce claves ni al proveedor: recibe `fetchAudio(texto) -> Promise<Blob>` de quien lo usa. Si una frase falla, esa frase se dice con la voz del navegador:
 * la entrevista nunca queda muda. cancel() corta lo que suena y descarta lo pendiente (interrupción del paciente). */
(function (root) {
  'use strict';
  var MAX_CHARS = 380, MIN_FIRST = 18, PREFETCH = 2, FIRST_BYTE_MS = 8000, OFF_MS = 10 * 60 * 1000, QUOTA_OFF_MS = 30 * 1000;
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
   * opciones: fetchAudio(texto) -> Promise<Blob> (rechaza con { code } si falla), onspeaking(bool), onerror(code, detalle).
   * Devuelve { push(delta), flush(), cancel(), unlock(), idle(), speaking(), destroy() }.
   */
  function create(opts) {
    opts = opts || {};
    var audio = new Audio(); audio.setAttribute('playsinline', ''); audio.preload = 'auto';
    var gen = 0, buffer = '', cola = [], tocando = false, offUntil = 0, vivo = true, hablando = false, enVuelo = 0;

    function setHablando(v) { if (hablando === v) return; hablando = v; if (opts.onspeaking) { try { opts.onspeaking(v); } catch (e) { /* quien escucha maneja sus errores */ } } }
    function limpiarAudio() {
      audio.onended = audio.onerror = audio.onplay = null;
      try { audio.pause(); audio.removeAttribute('src'); audio.load(); } catch (e) { /* sin audio */ }
    }
    function quitarBlobs() { cola.forEach(function (it) { if (it.abort) { try { it.abort.abort(); } catch (e) { /* ya terminó */ } } if (it.url) { try { URL.revokeObjectURL(it.url); } catch (e) { /* sin url */ } it.url = ''; } }); }

    function pedir(it, mi) {
      if (it.estado !== 'nuevo') return;
      it.estado = 'pidiendo'; enVuelo++;
      var ctl = typeof AbortController === 'function' ? new AbortController() : null; it.abort = ctl;
      var timer = setTimeout(function () { if (ctl) { try { ctl.abort(); } catch (e) { /* ya terminó */ } } }, FIRST_BYTE_MS);
      var p; try { p = Promise.resolve(opts.fetchAudio(it.texto, ctl ? ctl.signal : undefined)); } catch (e) { p = Promise.reject(e); }
      p.then(function (blob) {
        clearTimeout(timer); if (mi !== gen) return; enVuelo--;
        if (!blob || typeof blob.size !== 'number' || blob.size < 200) { it.estado = 'fallo'; } else { it.url = URL.createObjectURL(blob); it.estado = 'listo'; }
        avanzar(); prefetch();
      }, function (error) {
        clearTimeout(timer); if (mi !== gen) return; enVuelo--;
        var code = error && error.code ? String(error.code) : 'red';
        // Sin configurar / sin cupo: no se insiste con ElevenLabs por un rato (se usa la voz del navegador).
        if (/^(tts_not_configured|tts_provider_quota|tts_not_active)$/.test(code)) offUntil = Date.now() + OFF_MS;
        else if (code === 'tts_quota') offUntil = Date.now() + QUOTA_OFF_MS; // puede ser una ráfaga pasajera: pausa corta
        try { if (root.console && root.console.info) root.console.info('[MILA voz] frase con la voz del navegador:', code, error && error.detalle ? String(error.detalle).slice(0, 40) : ''); } catch (e2) { /* sin consola */ }
        if (opts.onerror) { try { opts.onerror(code, error && error.detalle ? String(error.detalle).slice(0, 40) : ''); } catch (e3) { /* idem */ } }
        it.estado = 'fallo'; avanzar(); prefetch();
      });
    }
    function prefetch() {
      var mi = gen;
      for (var i = 0; i < cola.length && enVuelo < PREFETCH; i++) { if (cola[i].estado === 'nuevo') { if (Date.now() < offUntil) cola[i].estado = 'fallo'; else pedir(cola[i], mi); } }
    }
    function terminarFrase(mi) { if (mi !== gen) return; var h = cola.shift(); if (h && h.url) { try { URL.revokeObjectURL(h.url); } catch (e) { /* sin url */ } h.url = ''; } tocando = false; avanzar(); }
    function avanzar() {
      if (!vivo || tocando) return;
      var it = cola[0];
      if (!it) { setHablando(false); return; }
      if (it.estado === 'nuevo') { prefetch(); if (cola[0].estado === 'nuevo') return; it = cola[0]; }
      if (it.estado === 'pidiendo') return; // aún no llega: se reanuda cuando llegue
      var mi = gen; tocando = true;
      if (it.estado === 'listo' && it.url) {
        audio.onplay = function () { if (mi === gen) setHablando(true); };
        audio.onended = function () { if (it.url) { try { URL.revokeObjectURL(it.url); } catch (e) { /* sin url */ } it.url = ''; } terminarFrase(mi); };
        audio.onerror = function () { if (mi !== gen) return; hablarConNavegador(it, mi); };
        audio.src = it.url;
        var p; try { p = audio.play(); } catch (e) { hablarConNavegador(it, mi); return; }
        if (p && typeof p.catch === 'function') p.catch(function () { if (mi === gen) hablarConNavegador(it, mi); });
        return;
      }
      hablarConNavegador(it, mi);
    }
    function hablarConNavegador(it, mi) {
      if (mi !== gen) return;
      limpiarAudio();
      if (!browserTts()) { terminarFrase(mi); return; }
      try {
        var u = new root.SpeechSynthesisUtterance(it.texto); u.lang = 'es-MX';
        u.onstart = function () { if (mi === gen) setHablando(true); };
        u.onend = u.onerror = function () { terminarFrase(mi); };
        root.speechSynthesis.cancel(); root.speechSynthesis.speak(u);
      } catch (e) { terminarFrase(mi); }
    }
    function encolar(frases) {
      frases.forEach(function (f) { if (f) cola.push({ texto: f.slice(0, MAX_CHARS), estado: 'nuevo', url: '', abort: null }); });
      prefetch(); avanzar();
    }

    return {
      /** Recibe un pedazo del texto de MILA (delta). Dice las frases completas en cuanto se forman. */
      push: function (delta) { if (!vivo || !delta) return; buffer += String(delta); var r = cortar(buffer, false); buffer = r.resto; if (r.frases.length) encolar(r.frases); },
      /** Fin de la respuesta: dice lo que quede en el búfer. */
      flush: function () { if (!vivo) return; var r = cortar(buffer, true); buffer = ''; if (r.frases.length) encolar(r.frases); },
      /** El paciente interrumpe (o se cierra): corta lo que suena y descarta lo pendiente. No se llama a nadie al terminar. */
      cancel: function () { gen++; buffer = ''; quitarBlobs(); cola = []; tocando = false; enVuelo = 0; limpiarAudio(); if (browserTts()) { try { root.speechSynthesis.cancel(); } catch (e) { /* sin voz */ } } setHablando(false); },
      /** Debe llamarse dentro de un toque del usuario (iOS/Safari bloquean audio sin él): deja el elemento de audio habilitado para las frases siguientes. */
      unlock: function () { try { audio.src = SILENCE; var p = audio.play(); if (p && p.catch) p.catch(function () { /* sin permiso aún */ }); } catch (e) { /* sin audio */ } },
      /** ¿No hay nada por decir ni diciéndose? */
      idle: function () { return !buffer && !cola.length && !tocando; },
      speaking: function () { return hablando; },
      destroy: function () { this.cancel(); vivo = false; }
    };
  }

  root.SmylMilaRtVoice = Object.freeze({ create: create, cortar: cortar });
})(typeof window !== 'undefined' ? window : globalThis);
