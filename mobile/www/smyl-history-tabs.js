/* SMYL · Historia clínica: una sección a la vez.
 * Varios módulos agregan secciones al expediente de forma asíncrona (consentimientos, privacidad, antecedentes) y cada uno
 * calcula su propio número. Este módulo, sin tocar los datos, (1) renumera por orden real en pantalla y (2) muestra solo la
 * sección elegida en el índice lateral. Solo cambia la presentación: no lee, guarda ni borra nada clínico. */
(function (root, factory) { var api = factory(); if (typeof module === 'object' && module.exports) module.exports = api; else root.SmylHistoryTabs = api; })(globalThis, function () {
  'use strict';
  var PREFIX = 'p360-hc-';
  /* Orden por uso: primero lo que cambia la atención; contacto y notas al final. */
  var ORDER = ['safety', 'proposals', 'medical', 'dental', 'habits', 'background', 'exploration', 'consents', 'privacy', 'admin'];
  function rank(key) { var i = ORDER.indexOf(key); return i < 0 ? ORDER.length : i; }
  function keyOf(band) { return String(band.id || '').slice(PREFIX.length); }
  function attach(host) {
    if (!host || !host.querySelector || host.__hcTabs) return false;
    var main = host.querySelector('.p360-hc-main'), index = host.querySelector('.p360-hc-index');
    if (!main || !index) return false;
    host.__hcTabs = true;
    var active = '', queued = false, observer = new MutationObserver(function () { schedule(); });
    function bands() { return Array.prototype.filter.call(host.querySelectorAll('.p360-hc-band'), function (b) { return b.id && b.id.indexOf(PREFIX) === 0 && !b.hidden; }); }
    function buttonFor(key) { return index.querySelector('[data-hc-goto="' + key + '"]'); }
    function apply() {
      queued = false; observer.disconnect();
      var raw = bands(), list = raw.slice().sort(function (a, b) { return rank(keyOf(a)) - rank(keyOf(b)) || raw.indexOf(a) - raw.indexOf(b); });
      if (list.some(function (b, k) { return b !== raw[k]; })) { var foot = main.querySelector('.p360-hc-footer'); list.forEach(function (b) { main.insertBefore(b, foot || null); }); }
      if (!list.length) { observer.observe(host, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'] }); return; }
      if (!active || !list.some(function (b) { return keyOf(b) === active; })) active = keyOf(list[0]);
      var ordered = [];
      Array.prototype.forEach.call(host.querySelectorAll('.p360-hc-band[hidden]'), function (b) { var hb = b.id ? buttonFor(b.id.slice(PREFIX.length)) : null; if (hb) hb.hidden = true; });
      list.forEach(function (band, i) {
        var key = keyOf(band), on = key === active, num = band.querySelector('.p360-hc-num'), btn = buttonFor(key);
        if (num && num.textContent !== String(i + 1)) num.textContent = String(i + 1);
        band.classList.toggle('is-tab-hidden', !on);
        var pend = 0; Array.prototype.forEach.call(band.querySelectorAll('.p360-hc-row[data-state="pending"]'), function (r) { pend += Number(r.getAttribute('data-count')) || 1; });
        pend += band.querySelectorAll('.p360-enc-prop').length;
        if (btn) {
          btn.hidden = false; if (btn.className) btn.className = '';
          var label = btn.getAttribute('data-hc-label') || btn.textContent.replace(/^\s*\d+\s*·\s*/, '');
          btn.setAttribute('data-hc-label', label);
          var dot = btn.querySelector('.p360-hc-dot'), next = (i + 1) + ' · ' + label;
          if (btn.lastChild && btn.lastChild.nodeType === 3) { if (btn.lastChild.nodeValue !== next) btn.lastChild.nodeValue = next; }
          var badge = btn.querySelector('.p360-hc-count');
          if (pend) { if (!badge) { badge = document.createElement('span'); badge.className = 'p360-hc-count'; if (dot && dot.nextSibling) btn.insertBefore(badge, dot.nextSibling); else btn.appendChild(badge); } if (badge.textContent !== String(pend)) badge.textContent = String(pend); badge.setAttribute('aria-label', pend + (pend === 1 ? ' por confirmar' : ' por confirmar')); }
          else if (badge) badge.remove();
          if (on) btn.setAttribute('aria-current', 'true'); else btn.removeAttribute('aria-current');
          if (dot && btn.firstChild !== dot) btn.insertBefore(dot, btn.firstChild);
          ordered.push(btn);
        }
      });
      var current = Array.prototype.filter.call(index.querySelectorAll('[data-hc-goto]'), function (b) { return ordered.indexOf(b) >= 0; });
      if (current.some(function (b, k) { return b !== ordered[k]; })) { var progress = index.querySelector('.p360-hc-progress'); ordered.forEach(function (b) { index.insertBefore(b, progress || null); }); }
      observer.observe(host, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'] });
    }
    function schedule() { if (queued) return; queued = true; setTimeout(apply, 0); }
    function select(key) { active = key; apply(); var cur = buttonFor(key); if (cur && cur.scrollIntoView) { try { cur.scrollIntoView({ inline: 'center', block: 'nearest' }); } catch (e) {} } var band = host.querySelector('#' + PREFIX + key); if (band && band.focus) band.focus({ preventScroll: true }); if (band && band.scrollIntoView && globalThis.matchMedia && globalThis.matchMedia('(max-width: 900px)').matches) band.scrollIntoView({ block: 'start' }); }
    /* En fase de captura: evita que cada módulo desplace la página hacia su sección; aquí solo se cambia de pestaña. */
    index.addEventListener('click', function (event) {
      var btn = event.target.closest && event.target.closest('[data-hc-goto]');
      if (!btn || !index.contains(btn)) return;
      event.stopPropagation(); event.preventDefault();
      select(btn.getAttribute('data-hc-goto'));
    }, true);
    host.addEventListener('click', function (event) {
      var open = host.querySelector('.p360-hc-more[open]');
      if (open && (!open.contains(event.target) || (event.target.closest && event.target.closest('.p360-hc-more-menu button')))) open.removeAttribute('open');
      var jump = event.target.closest && event.target.closest('[data-hc-jump]');
      if (jump && host.contains(jump)) { event.preventDefault(); select(jump.getAttribute('data-hc-jump')); }
    });
    apply();
    return true;
  }
  return { attach: attach };
});
