/* Simulador · imagen para compartir o descargar (fase 5).
   Arma UNA imagen «Hoy | Propuesta» con la marca legal dibujada en el lienzo:
   - esquina del lado «Propuesta»: «Simulación ilustrativa · No es un resultado real»;
   - pie: aviso de que se creó con apoyo de inteligencia artificial + clínica y responsable SOLO si hay datos (nunca se inventan).
   También trae el texto del mensaje de WhatsApp (se edita AQUÍ, en un solo lugar) y la lógica de «compartir con archivo» (Web Share API) con
   descarga como respaldo. Un resultado «rechazado» nunca se comparte. Sin red: no guarda nada ni abre ningún expediente. */
(function (root, factory) {
  const model = factory();
  if (typeof module === 'object' && module.exports) module.exports = model; else root.SmylShare = model;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // ── Textos (editables en este único lugar) ───────────────────────────────────────────────────────────────────────────────────
  const MARK_TEXT = 'Simulación ilustrativa · No es un resultado real';
  const LABEL_BEFORE = 'Hoy';
  const LABEL_AFTER = 'Propuesta';
  const FOOTER_TEXT = 'Imagen creada con apoyo de inteligencia artificial a partir de tu fotografía. Muestra una posible apariencia; el resultado real depende de tu valoración clínica, de tus dientes y del tratamiento.';
  const WHATSAPP_TEMPLATE = 'Hola {nombre}, te compartimos la simulación de sonrisa que hicimos en {clinica}. Es una ilustración: muestra una posible apariencia, no un resultado garantizado. En tu valoración te explicamos qué tratamiento haría falta y qué se puede lograr en tu caso. ¿Agendamos?';
  const REJECTED_MESSAGE = 'Esta vista previa no salió bien, por eso no se puede compartir. Prueba otra versión.';
  // Texto mínimo: al menos 2.5 % del alto de la imagen exportada (se comprueba en plan()).
  const MIN_FONT_RATIO = 0.025;
  const FILE_NAME = 'simulacion-de-sonrisa.png';

  const clean = (value, max) => String(value == null ? '' : value).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max || 120);

  // «Dr(a). Nombre» y cédula: solo si existen en la configuración de la clínica. Hoy la configuración solo trae el nombre de la clínica,
  // así que normalmente el pie no nombra a un responsable.
  function responsibleOf(config) {
    const c = config && typeof config === 'object' ? config : {};
    const source = [c.responsable, c.profesional, c.doctor].find(v => v && (typeof v === 'object' || typeof v === 'string'));
    let name = '', licence = '';
    if (typeof source === 'string') name = clean(source, 100);
    else if (source) { name = clean(source.nombre || source.name, 100); licence = clean(source.cedula || source.cedulaProfesional || source.licence, 30); }
    if (!licence) licence = clean(c.cedula || c.cedulaProfesional, 30);
    return name ? { name: name, licence: licence } : null;
  }

  function footerText(info) {
    const i = info || {};
    const clinic = clean(i.clinic, 100);
    const r = i.responsible && i.responsible.name ? i.responsible : null;
    let line = FOOTER_TEXT;
    const tail = [];
    if (clinic) tail.push(clinic);
    if (r) tail.push('Responsable: ' + clean(r.name, 100) + (r.licence ? ', Céd. Prof. ' + clean(r.licence, 30) : ''));
    if (tail.length) line += ' ' + tail.join(' · ') + '.';
    return line;
  }

  function whatsappText(info) {
    const i = info || {};
    const name = clean(i.name, 80), clinic = clean(i.clinic, 100);
    let text = WHATSAPP_TEMPLATE;
    text = name ? text.replace('{nombre}', name) : text.replace('Hola {nombre},', 'Hola,');
    return text.replace('{clinica}', clinic || 'nuestra clínica');
  }

  function whatsappUrl(phone, text) {
    const digits = String(phone == null ? '' : phone).replace(/\D/g, '');
    return 'https://wa.me/' + digits + '?text=' + encodeURIComponent(text);
  }

  // Un resultado rechazado jamás se comparte. Cualquier otro veredicto (incluido «no verificado») sí puede compartirse.
  function canShare(verdict) { return verdict !== 'rechazado'; }

  // ── Diseño de la imagen (geometría pura, sin lienzo) ───────────────────────────────────────────────────────────────────────────
  // wrap: parte `text` en renglones que quepan en `width` con la función `measure(texto) → ancho en px`.
  function wrap(text, width, measure) {
    const words = String(text).split(/\s+/).filter(Boolean), lines = [];
    let line = '';
    for (const word of words) {
      const next = line ? line + ' ' + word : word;
      if (line && measure(next) > width) { lines.push(line); line = word; } else line = next;
    }
    if (line) lines.push(line);
    return lines;
  }

  // info: { beforeW, beforeH, afterW, afterH, footer }; measure(texto, px) → ancho. Devuelve las medidas del lienzo y de cada elemento.
  function plan(info, measure) {
    const maxH = 1400;
    const panelH = Math.min(maxH, Math.max(1, Math.round(info.afterH || info.beforeH || 1)));
    const wB = Math.round((info.beforeW / Math.max(1, info.beforeH)) * panelH), wA = Math.round((info.afterW / Math.max(1, info.afterH)) * panelH);
    const W = wB + wA;
    let font = Math.max(14, Math.round(panelH * 0.03));
    for (let i = 0; i < 12; i++) {
      const m = text => measure(text, font);
      const pad = Math.round(font * 0.7);
      const footerLines = wrap(info.footer, W - pad * 2, m);
      const footerH = Math.round(footerLines.length * font * 1.35 + pad * 2);
      const markMax = Math.max(1, wA - pad * 3);
      const markLines = wrap(MARK_TEXT, markMax, m);
      const H = panelH + footerH;
      if (font / H >= MIN_FONT_RATIO) {
        return { W: W, H: H, panelH: panelH, font: font, pad: pad, ratio: font / H, panels: { before: { x: 0, y: 0, w: wB, h: panelH }, after: { x: wB, y: 0, w: wA, h: panelH } }, footerLines: footerLines, footerY: panelH, footerH: footerH, markLines: markLines };
      }
      font += 1;
    }
    throw new Error('layout');
  }

  // Dibuja en un contexto 2D (real o falso en pruebas). `images`: { before, after } aptas para drawImage.
  function draw(ctx, p, images) {
    ctx.fillStyle = '#101426'; ctx.fillRect(0, 0, p.W, p.H);
    ctx.drawImage(images.before, p.panels.before.x, p.panels.before.y, p.panels.before.w, p.panels.before.h);
    ctx.drawImage(images.after, p.panels.after.x, p.panels.after.y, p.panels.after.w, p.panels.after.h);
    ctx.textBaseline = 'top';
    ctx.font = '600 ' + p.font + 'px Inter, Arial, sans-serif';
    const lineH = Math.round(p.font * 1.35), pill = (x, y, w, lines) => {
      ctx.fillStyle = 'rgba(8,12,28,.68)'; ctx.fillRect(x, y, w, lines * lineH + Math.round(p.pad * 0.6));
    };
    // Rótulos «Hoy» y «Propuesta» (arriba a la izquierda de cada lado).
    [[LABEL_BEFORE, p.panels.before], [LABEL_AFTER, p.panels.after]].forEach(function (entry) {
      const w = Math.round(ctx.measureText(entry[0]).width + p.pad * 2);
      pill(entry[1].x + p.pad, p.pad, w, 1);
      ctx.fillStyle = '#ffffff'; ctx.fillText(entry[0], entry[1].x + p.pad * 2, p.pad + Math.round(p.pad * 0.3));
    });
    // Esquina del lado «Propuesta»: abajo a la derecha del panel, sobre un fondo oscuro para que se lea sobre cualquier foto.
    const markW = Math.max.apply(null, p.markLines.map(l => ctx.measureText(l).width)) + p.pad * 2;
    const markH = p.markLines.length * lineH + Math.round(p.pad * 0.6);
    const mx = p.panels.after.x + p.panels.after.w - markW - p.pad, my = p.panels.after.h - markH - p.pad;
    pill(mx, my, markW, p.markLines.length);
    ctx.fillStyle = '#ffffff';
    p.markLines.forEach(function (line, i) { ctx.fillText(line, mx + p.pad, my + Math.round(p.pad * 0.3) + i * lineH); });
    // Pie.
    ctx.fillStyle = '#0b0f20'; ctx.fillRect(0, p.footerY, p.W, p.footerH);
    ctx.fillStyle = '#e8edf8'; ctx.font = '400 ' + p.font + 'px Inter, Arial, sans-serif';
    p.footerLines.forEach(function (line, i) { ctx.fillText(line, p.pad, p.footerY + p.pad + i * lineH); });
  }

  function loadImage(url) {
    return new Promise(function (resolve, reject) {
      const image = new Image(); image.onload = function () { resolve(image); }; image.onerror = function () { reject(new Error('image')); }; image.src = url;
    });
  }

  // Compone la imagen final. `info`: { before, after (URLs de datos), clinic, responsible }. Devuelve { canvas, plan }.
  async function compose(info, deps) {
    const d = deps || {};
    const load = d.loadImage || loadImage;
    const [before, after] = await Promise.all([load(info.before), load(info.after)]);
    const canvas = d.createCanvas ? d.createCanvas(1, 1) : document.createElement('canvas');
    const probe = canvas.getContext('2d');
    const measure = (text, px) => { probe.font = '400 ' + px + 'px Inter, Arial, sans-serif'; return probe.measureText(text).width; };
    const p = plan({ beforeW: before.naturalWidth || before.width, beforeH: before.naturalHeight || before.height, afterW: after.naturalWidth || after.width, afterH: after.naturalHeight || after.height, footer: footerText(info) }, measure);
    canvas.width = p.W; canvas.height = p.H;
    draw(canvas.getContext('2d'), p, { before: before, after: after });
    return { canvas: canvas, plan: p };
  }

  function toBlob(canvas) {
    return new Promise(function (resolve, reject) {
      if (canvas.toBlob) canvas.toBlob(function (blob) { blob ? resolve(blob) : reject(new Error('blob')); }, 'image/png');
      else reject(new Error('blob'));
    });
  }

  // Compartir con archivo cuando el navegador lo permite. Devuelve 'shared' | 'cancelled' | 'unsupported'.
  async function shareFile(blob, text, nav, FileCtor) {
    const n = nav || (typeof navigator !== 'undefined' ? navigator : null), F = FileCtor || (typeof File !== 'undefined' ? File : null);
    if (!n || !F || typeof n.share !== 'function' || typeof n.canShare !== 'function') return 'unsupported';
    const file = new F([blob], FILE_NAME, { type: 'image/png' });
    if (!n.canShare({ files: [file] })) return 'unsupported';
    try { await n.share({ files: [file], text: text, title: 'Simulación de sonrisa' }); return 'shared'; }
    catch (error) { return error && error.name === 'AbortError' ? 'cancelled' : 'unsupported'; }
  }

  function download(blob, doc) {
    const d = doc || document, url = URL.createObjectURL(blob), a = d.createElement('a');
    a.href = url; a.download = FILE_NAME; d.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
  }

  return { MARK_TEXT: MARK_TEXT, LABEL_BEFORE: LABEL_BEFORE, LABEL_AFTER: LABEL_AFTER, FOOTER_TEXT: FOOTER_TEXT, WHATSAPP_TEMPLATE: WHATSAPP_TEMPLATE, REJECTED_MESSAGE: REJECTED_MESSAGE, MIN_FONT_RATIO: MIN_FONT_RATIO, FILE_NAME: FILE_NAME,
    responsibleOf: responsibleOf, footerText: footerText, whatsappText: whatsappText, whatsappUrl: whatsappUrl, canShare: canShare, wrap: wrap, plan: plan, draw: draw, compose: compose, toBlob: toBlob, shareFile: shareFile, download: download };
});
