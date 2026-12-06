(function () {
  'use strict';

  // This helper never stores a transcript. The existing server RPC still decides
  // which rules the current clinic, user and channel may see.
  const maxGap = 30 * 60 * 1000;
  const words = text => String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const formats = {
    image: /\b(?:fotos?|fotografias?|imagenes?|imagen)\b/,
    video: /\b(?:videos?|videitos?|clips?)\b/,
    audio: /\b(?:audios?|notas? de voz)\b/
  };
  const request = /\b(?:fotos?|fotografias?|imagenes?|imagen|videos?|videitos?|clips?|audios?|notas? de voz|ejemplos?|antes y despues|como (?:se ven?|quedan?|lucen?))\b/;
  // Only elliptical requests inherit a topic. A noun outside this vocabulary
  // (e.g. "un video de implantes") leaves the current message on its own.
  const followUpWords = new Set((
    'a al algo algun alguna algunos algunas antes asi audio audios clip clips como comparte comparten compartes compartir compartirme compartan comparteme ' +
    'con de del despues el en ensena ensename ensenan ensenas ensenar ensenarme envie envia envien enviame envian envias enviar enviarme enviarias ' +
    'ejemplo ejemplos eso esa ese estas estos esto esos esas favor foto fotos fotografia fotografias gracias gustaria hay hola imagen imagenes ' +
    'la las lo los luce lucen manda mandame mandan mandas mandar mandarme mandarias mandarian me muestra muestrame muestran muestras mostrar mostrarme ' +
    'mas nota notas o otro otra otros otras para pasa pasame pasan pasas pasar pasarme por porfa podrias podrian podria posible puede pueden puedes ' +
    'queda quedan quiero quisiera recibir respecto se si sobre tienen tiene tienes tambien tendras tendran un una unas unos ver vemos ve ven video videos videito videitos voz y ya'
  ).split(' '));
  function declined(text) {
    return /\b(?:no|nunca|tampoco|basta|baja|cancelar|cancela|olvidalo|detente|rechazo|sin (?:fotos?|videos?|audios?|imagenes|imagen|ejemplos?))\b/.test(text);
  }

  // An explicit request can only be reiterated by naming the same format.
  // Keep the original words for the server's topic and exclusion checks.
  function repeatsRequest(now, topic, prior) {
    if (!/^(?:la foto|las fotos|la fotografia|las fotografias|la imagen|las imagenes|el video|los videos|el clip|los clips)(?: por favor| porfa)?$/.test(now)) return false;
    if (/[\d@/:;,\n]|www\.|[a-z]\.[a-z]/i.test(prior) || formats.audio.test(topic) ||
        formats.image.test(now) !== formats.image.test(topic) || formats.video.test(now) !== formats.video.test(topic)) return false;
    if (/\b(?:mi|mis|mio|mia|tus|su|sus|pacientes?|expediente|radiografias?|rayos|tomografia|receta|diagnostico|dolor|duele|sangrado|fiebre|hinchazon|urgencia|urgente|inflamacion|simulacion|asesor|asesora|doctor|doctora|humano|persona|clinica|cita|agendar|precio|pago|presupuesto|cotizacion|queja|problema|sin|y|e|o|u|pero|ahora|mejor|tambien|otra|otro|correo|telefono|whatsapp)\b/.test(topic)) return false;
    return /^(?:hola )?(?:por favor )?(?:solicito|quiero|quisiera|me gustaria|me mandas|me envias|me compartes|mandame|enviame|comparteme|muestrame|tienes|tienen)(?: ver| recibir)? (?:(?:un|una|unas|unos|la|las|el|los) )?(?:fotos?|fotografias?|imagen|imagenes|videos?|clips?) (?:de|del) [a-z]+(?: [a-z]+){0,5}$/.test(topic);
  }

  function requestText(message, previous) {
    const current = String(message || '').trim();
    const now = words(current);
    if (!now || declined(now)) return '';
    const prior = String(previous || '').trim();
    if (!prior || current.length > 220 || prior.length > 480 || !request.test(now) ||
        !now.split(' ').every(word => followUpWords.has(word))) return current;
    const topic = words(prior);
    if (!topic || declined(topic) || /@|https?:|(?:\d[\s().+-]*){7}/i.test(prior)) return current;
    if (request.test(topic) && !repeatsRequest(now, topic, prior)) return current;
    return prior + '\n' + current;
  }

  function matchesFormat(message, path, mime) {
    const text = words(message);
    const requested = Object.keys(formats).filter(kind => formats[kind].test(text));
    if (!requested.length) return true;
    const ext = String(path || '').split('.').pop().toLowerCase();
    const kind = mime ? mime.split('/')[0] :
      ({ png: 'image', jpg: 'image', jpeg: 'image', mp4: 'video', m4a: 'audio', mp3: 'audio' })[ext];
    return requested.includes(kind);
  }

  function sameThread(item, conv) {
    return Boolean(item && conv?.id && !item.deleted && !item.deleted_at && item.role !== 'system' &&
      (!conv.tenant_id || !window.tenantId || conv.tenant_id === window.tenantId) &&
      (!item.conversation_id || item.conversation_id === conv.id) &&
      (!item.tenant_id || item.tenant_id === (conv.tenant_id || window.tenantId)) &&
      (!item.channel || item.channel === conv.channel));
  }
  function patient(item) {
    return (item.author_type ? item.author_type === 'patient' : item.role === 'user') &&
      (!item.media_type || item.media_type === 'text') && !item.media_url && !item.placeholder && !item.is_placeholder &&
      typeof item.content === 'string' && item.content.trim();
  }
  function previousPatientText(items, last, conv) {
    if (!conv?.id || !Array.isArray(items) || !sameThread(last, conv) || !patient(last)) return '';
    const end = items.lastIndexOf(last);
    if (end < 1) return '';
    const time = Date.parse(last.created_at);
    if (!Number.isFinite(time)) return '';
    // Allow intervening automatic responses, never team messages, deleted
    // messages or older sessions. Do not search further for a more useful topic.
    for (let i = end - 1; i >= Math.max(0, end - 5); i--) {
      const turn = items[i];
      if (!sameThread(turn, conv)) return '';
      if (turn.author_type === 'assistant' || (!turn.author_type && turn.role === 'assistant')) continue;
      if (!patient(turn) || (turn.id && turn.id === last.id)) return '';
      const elapsed = time - Date.parse(turn.created_at);
      return elapsed >= 0 && elapsed <= maxGap ? turn.content.trim() : '';
    }
    return '';
  }

  window.SmylMediaContext = Object.freeze({ previousPatientText, requestText, matchesFormat, sameThread });
})();
