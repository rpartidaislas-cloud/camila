/* Voz de MILA: habla con ElevenLabs (función mila-tts) y, si no está disponible o falla, con la voz del navegador. Nunca deja a MILA muda.
 * La clave de ElevenLabs NO está aquí: vive en el servidor. Este módulo solo pide el audio de un texto que MILA ya va a decir.
 * Reutilizable: lo usa el orbe flotante hoy y las conversaciones en tiempo real después (misma función, frase por frase). */
(function (root) {
  'use strict';
  var MAX_CHARS = 400, CACHE_MAX = 24, FIRST_BYTE_MS = 6000, OFF_MS = 10 * 60 * 1000;
  var state = { seq: 0, audio: null, url: '', offUntil: 0, cache: [], abort: null, done: null };

  function sb() { return root.sb; }
  function browserTts() { return typeof root.speechSynthesis !== 'undefined' && typeof root.SpeechSynthesisUtterance !== 'undefined'; }
  function available() { return !!(sb() && sb().functions && typeof sb().functions.invoke === 'function') || browserTts(); }

  function stopPlayback() {
    if (state.abort) { try { state.abort.abort(); } catch (e) { /* ya terminó */ } state.abort = null; }
    if (state.audio) { var a = state.audio; state.audio = null; try { a.onended = a.onerror = a.onplay = null; a.pause(); a.removeAttribute('src'); a.load(); } catch (e) { /* sin audio */ } }
    if (state.url) { try { URL.revokeObjectURL(state.url); } catch (e) { /* sin url */ } state.url = ''; }
    if (browserTts()) { try { root.speechSynthesis.cancel(); } catch (e) { /* sin voz del navegador */ } }
  }
  // Corta lo que esté sonando (o por sonar) y descarta cualquier audio que aún llegue.
  function cancel() { state.seq++; stopPlayback(); }

  // La memoria de frases puede contener datos de pacientes: se vacía al cerrar sesión (o al cambiar de clínica, que implica otra sesión).
  var authWatching = false;
  function watchAuth() {
    if (authWatching || !sb() || !sb().auth || typeof sb().auth.onAuthStateChange !== 'function') return;
    authWatching = true;
    try { sb().auth.onAuthStateChange(function (event) { if (event === 'SIGNED_OUT') { state.cache = []; state.offUntil = 0; cancel(); } }); } catch (e) { authWatching = false; }
  }
  function cacheGet(text) { for (var i = 0; i < state.cache.length; i++) if (state.cache[i].text === text) { var hit = state.cache.splice(i, 1)[0]; state.cache.push(hit); return hit.blob; } return null; }
  function cachePut(text, blob) { if (!blob || blob.size > 400 * 1024) return; state.cache.push({ text: text, blob: blob }); while (state.cache.length > CACHE_MAX) state.cache.shift(); }

  // Pide el audio al servidor. Devuelve { blob } o lanza un error con `code` (tts_not_configured, tts_quota, tts_provider_error, tts_patient_consent, red).
  async function fetchAudio(text, patientId, signal) {
    var res = await sb().functions.invoke('mila-tts', { body: patientId ? { text: text, paciente_id: patientId } : { text: text }, signal: signal });
    var data = res && res.data, err = res && res.error;
    if (err) {
      var body = null;
      if (err.context && typeof err.context.json === 'function') { try { body = await err.context.json(); } catch (e) { /* sin cuerpo */ } }
      var e2 = new Error((body && body.error) || 'No se pudo generar la voz.'); e2.code = (body && body.code) || (err.name === 'FunctionsFetchError' ? 'red' : 'tts_provider_error'); e2.detalle = body && body.detalle ? String(body.detalle).slice(0, 40) : '';
      try { if (root.console && root.console.info) root.console.info('[MILA voz] se usa la voz del navegador:', e2.code, e2.detalle); } catch (e4) { /* sin consola */ }
      throw e2;
    }
    if (!data || typeof data.size !== 'number' || data.size < 200) { var e3 = new Error('Audio vacío.'); e3.code = 'tts_provider_error'; throw e3; }
    return new Blob([data], { type: 'audio/mpeg' });
  }

  function speakWithBrowser(text, o, finish) {
    if (!browserTts()) { finish(); return; }
    try {
      var u = new root.SpeechSynthesisUtterance(text); u.lang = 'es-MX';
      u.onstart = function () { if (o.onstart) o.onstart('browser'); };
      u.onend = u.onerror = function () { finish(); };
      root.speechSynthesis.cancel(); root.speechSynthesis.speak(u);
    } catch (e) { finish(); }
  }

  function play(blob, o, finish, fallback, seq) {
    var url = URL.createObjectURL(blob), a = new Audio(url); state.audio = a; state.url = url;
    a.onplay = function () { if (seq === state.seq && o.onstart) o.onstart('elevenlabs'); };
    a.onended = function () { if (seq === state.seq) finish(); };
    a.onerror = function () { if (seq === state.seq) fallback(); };
    var p; try { p = a.play(); } catch (e) { fallback(); return; }
    if (p && typeof p.catch === 'function') p.catch(function () { if (seq === state.seq) fallback(); }); // el navegador puede bloquear audio sin interacción previa
  }

  /**
   * Dice `text`. Opciones: patientId (si lo dicho se refiere a un paciente: el servidor exige su autorización de IA), onstart(proveedor), onend().
   * onend se llama una sola vez al terminar de hablar (con ElevenLabs o con la voz del navegador). Si se corta con cancel() o llega otro speak(), NO se llama: quien cortó decide qué sigue.
   */
  function speak(text, o) {
    o = o || {}; text = String(text == null ? '' : text).replace(/\s+/g, ' ').trim().slice(0, MAX_CHARS);
    watchAuth(); cancel(); var seq = state.seq, ended = false;
    function finish() { if (ended) return; ended = true; if (seq === state.seq && state.audio) { state.audio = null; } if (o.onend) { try { o.onend(); } catch (e) { /* el que habla maneja sus errores */ } } }
    if (!text) { finish(); return; }
    var fallback = function () { if (seq !== state.seq || ended) return; stopPlayback(); speakWithBrowser(text, o, finish); };
    if (!sb() || !sb().functions || Date.now() < state.offUntil) { speakWithBrowser(text, o, finish); return; }
    var hit = cacheGet(text);
    if (hit) { play(hit, o, finish, fallback, seq); return; }
    var ctl = typeof AbortController === 'function' ? new AbortController() : null; state.abort = ctl;
    var timer = setTimeout(function () { if (ctl) { try { ctl.abort(); } catch (e) { /* ya terminó */ } } }, FIRST_BYTE_MS);
    fetchAudio(text, o.patientId || null, ctl ? ctl.signal : undefined).then(function (blob) {
      clearTimeout(timer); if (seq !== state.seq) return;
      cachePut(text, blob); play(blob, o, finish, fallback, seq);
    }, function (error) {
      clearTimeout(timer); if (seq !== state.seq) return;
      // Sin configurar / sin cupo / sin autorización: no se insiste por un rato. Un fallo de red o un corte puntual solo usa la voz del navegador esta vez.
      if (error && /^(tts_not_configured|tts_quota|tts_provider_quota)$/.test(error.code)) state.offUntil = Date.now() + OFF_MS;
      fallback();
    });
  }

  root.SmylMilaVoice = Object.freeze({ speak: speak, cancel: cancel, available: available, _state: state });
})(typeof window !== 'undefined' ? window : globalThis);
