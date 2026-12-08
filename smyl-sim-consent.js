/* Simulador · autorización FIRMADA del paciente para simulaciones sin paciente ligado (texto sim-consent-v2).
   Con paciente ligado (consultorio) no se usa: vale su autorización registrada. La firma se guarda con la función
   smyl_record_simulation_consent; aquí solo se guarda en memoria el id (hasta 24 h) y no se guarda en el almacenamiento del navegador. */
(function (root) {
  'use strict';
  // sim-consent-v1 (OpenAI) queda definido solo por compatibilidad con firmas ya guardadas; el cliente firma con v2 (OpenAI y Anthropic).
  const LEGACY_VERSION = 'sim-consent-v1';
  const LEGACY_TEXT = 'Autorizo a la clínica a procesar mi fotografía dental con inteligencia artificial mediante SMYL y sus proveedores (OpenAI, que procesa la imagen fuera de México) para crear una ilustración estética de cómo podría verse mi sonrisa. Entiendo que no es un diagnóstico, no indica tratamiento ni garantiza resultados. Si la clínica guarda la simulación, queda en mi perfil, aparte de mi expediente clínico.';
  const VERSION = 'sim-consent-v2';
  const TEXT = 'Autorizo a la clínica a procesar mi fotografía dental con inteligencia artificial mediante SMYL y sus proveedores (OpenAI y Anthropic, que procesan la imagen fuera de México) para crear una ilustración estética de cómo podría verse mi sonrisa. Entiendo que no es un diagnóstico, no indica tratamiento ni garantiza resultados. Si la clínica guarda la simulación, queda en mi perfil, aparte de mi expediente clínico.';
  const MAX_AGE_MS = 24 * 60 * 60 * 1000;
  const MISSING_MIGRATION = 'Falta aplicar la actualización de la base de datos para guardar la firma.';
  const NOTICE = 'La firma del paciente estará disponible cuando se aplique la actualización de la base de datos.';
  let cfg = null;
  let session = null;
  let fallback = false; // la función de firma no existe todavía: se vuelve a la casilla de la fase 1 en esta sesión
  let noticed = false;

  // configure({rpc(nombre, parámetros) → Promise<{data, error}>, scope() → texto que cambia con el paciente o las fotos})
  function configure(next) { cfg = next && typeof next.rpc === 'function' ? next : null; fallback = false; if (!cfg) session = null; }
  function enabled() { return !!cfg && !fallback; }
  function scopeKey() { try { return cfg && typeof cfg.scope === 'function' ? String(cfg.scope()) : ''; } catch (e) { return ''; } }
  function reset() { session = null; }
  // Firma vigente de esta sesión (misma persona, mismas fotos, menos de 24 h) o null.
  function current() {
    if (!session) return null;
    if (Date.now() - session.atMs > MAX_AGE_MS || session.scope !== scopeKey()) { session = null; return null; }
    return { id: session.id, at: session.at, signer: session.signer };
  }

  async function sha256Hex(bytes) {
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest)).map(function (b) { return b.toString(16).padStart(2, '0'); }).join('');
  }
  const textBytes = function (text) { return new TextEncoder().encode(text); };
  function pngBytes(dataUrl) {
    const raw = atob(String(dataUrl).slice(String(dataUrl).indexOf(',') + 1));
    const out = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }

  function signaturePad(canvas, onChange) {
    const W = 600, H = 200, ctx = canvas.getContext('2d');
    canvas.width = W; canvas.height = H;
    let drawing = false, last = null, distance = 0, inked = false;
    function blank() { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H); ctx.strokeStyle = '#111827'; ctx.fillStyle = '#111827'; ctx.lineWidth = 3; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; }
    blank();
    const point = function (event) { const r = canvas.getBoundingClientRect(); return { x: (event.clientX - r.left) * W / (r.width || W), y: (event.clientY - r.top) * H / (r.height || H) }; };
    canvas.addEventListener('pointerdown', function (event) { drawing = true; last = point(event); if (canvas.setPointerCapture) canvas.setPointerCapture(event.pointerId); ctx.beginPath(); ctx.arc(last.x, last.y, 1.5, 0, Math.PI * 2); ctx.fill(); event.preventDefault(); });
    canvas.addEventListener('pointermove', function (event) {
      if (!drawing) return;
      const next = point(event); distance += Math.hypot(next.x - last.x, next.y - last.y);
      ctx.beginPath(); ctx.moveTo(last.x, last.y); ctx.lineTo(next.x, next.y); ctx.stroke(); last = next;
      if (!inked && distance >= 40) { inked = true; onChange(); }
      event.preventDefault();
    });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (name) { canvas.addEventListener(name, function () { drawing = false; }); });
    return { inked: function () { return inked; }, png: function () { return canvas.toDataURL('image/png'); }, clear: function () { ctx.clearRect(0, 0, W, H); blank(); distance = 0; inked = false; onChange(); } };
  }

  function node(tag, cls, text) { const el = document.createElement(tag); if (cls) el.className = cls; if (text) el.textContent = text; return el; }

  // Sección para el diálogo: texto, nombre, quién firma y recuadro de firma. valid() dice si ya se puede autorizar.
  function buildSection() {
    const el = node('section', 'sv-sign');
    el.setAttribute('aria-label', 'Autorización firmada del paciente');
    const text = node('p', 'sv-sign-text', TEXT);
    const nameLabel = node('label', 'sv-sign-field', 'Nombre de quien firma');
    const name = node('input'); name.type = 'text'; name.maxLength = 120; name.autocomplete = 'off'; nameLabel.append(name);
    const roleLabel = node('label', 'sv-sign-field', 'Quién firma');
    const role = node('select');
    [['paciente', 'Paciente'], ['tutor', 'Madre, padre o tutor']].forEach(function (pair) { const o = node('option', '', pair[1]); o.value = pair[0]; role.append(o); });
    roleLabel.append(role);
    const canvas = node('canvas', 'sv-sign-canvas'); canvas.setAttribute('role', 'img'); canvas.setAttribute('aria-label', 'Recuadro para firmar con el dedo');
    const padLabel = node('p', 'sv-sign-hint', 'Firma dentro del recuadro con el dedo, lápiz táctil o mouse.');
    const clear = node('button', 'sv-sign-clear', 'Borrar firma'); clear.type = 'button';
    const message = node('p', 'sv-sign-error'); message.setAttribute('role', 'alert');
    const listeners = [];
    const changed = function () { listeners.forEach(function (fn) { fn(); }); };
    const pad = signaturePad(canvas, changed);
    const section = {
      el: el,
      valid: function () { return name.value.trim().length >= 2 && pad.inked(); },
      onChange: function (fn) { listeners.push(fn); },
      error: function (msg) { message.textContent = msg || ''; },
      busy: function (on) { [name, role, clear].forEach(function (c) { c.disabled = !!on; }); },
      values: function () { return { name: name.value.trim().slice(0, 120), role: role.value, png: pad.png() }; }
    };
    name.addEventListener('input', changed);
    clear.addEventListener('click', function () { pad.clear(); });
    el.append(text, nameLabel, roleLabel, padLabel, canvas, clear, message);
    return section;
  }

  function friendly(error) {
    const code = String(error && error.code || ''), msg = String(error && error.message || '');
    if (code === 'PGRST202' || code === '42883' || Number(error && error.status) === 404 || /could not find the function|does not exist/i.test(msg)) return MISSING_MIGRATION;
    if (code === '42501') return 'No tienes permiso para guardar esta firma.';
    if ((code === '22023' || code === '54000') && msg) return msg;
    return 'No se pudo guardar la firma. Intenta de nuevo.';
  }

  // Si falta la migración, se desactiva la firma en esta sesión (error.fallback) y el aviso sale una sola vez (error.notice).
  function failure(message) {
    const error = new Error(message);
    if (message === MISSING_MIGRATION) { fallback = true; session = null; error.fallback = true; error.notice = noticed ? '' : NOTICE; noticed = true; }
    return error;
  }

  // Guarda la firma del formulario y la recuerda en memoria. Lanza Error con texto para el dentista si no se pudo.
  async function record(section) {
    if (!cfg) throw new Error('No se pudo guardar la firma. Intenta de nuevo.');
    if (!section.valid()) throw new Error('Falta el nombre o la firma.');
    const v = section.values();
    let documentHash, signatureHash;
    try { documentHash = await sha256Hex(textBytes(TEXT)); signatureHash = await sha256Hex(pngBytes(v.png)); }
    catch (e) { throw new Error('Este navegador no pudo preparar la firma. Prueba con otro.'); }
    let result;
    try {
      result = await cfg.rpc('smyl_record_simulation_consent', {
        p_signer_name: v.name, p_signer_role: v.role, p_text_version: VERSION, p_document_sha256: documentHash,
        p_signature_png: v.png, p_signature_sha256: signatureHash, p_patient_id: null
      });
    } catch (e) { throw failure(friendly(e)); }
    if (!result || result.error || !result.data) throw failure(friendly(result && result.error));
    session = { id: String(result.data), at: new Date().toISOString(), atMs: Date.now(), signer: v.name, scope: scopeKey() };
    return current();
  }

  root.SmylSimConsent = { VERSION: VERSION, TEXT: TEXT, LEGACY_VERSION: LEGACY_VERSION, LEGACY_TEXT: LEGACY_TEXT, MISSING_MIGRATION: MISSING_MIGRATION, NOTICE: NOTICE, configure: configure, enabled: enabled, current: current, reset: reset, buildSection: buildSection, record: record };
})(typeof window === 'undefined' ? globalThis : window);
