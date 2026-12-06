import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const chromium = (() => { try { return createRequire(import.meta.url)('playwright').chromium; } catch { return null; } })();

const root = new URL('../', import.meta.url);
const tabs = readFileSync(new URL('smyl-history-tabs.js', root), 'utf8');

test('la historia clínica muestra una sección a la vez y renumera por orden real', { skip: !chromium && 'Playwright no está instalado' }, async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage(); page.setDefaultTimeout(5000);
  try {
  await page.setContent(`<style>.p360-hc-band.is-tab-hidden{display:none!important}</style>
    <div id="host"><nav class="p360-hc-index">
      <button data-hc-goto="safety"><span class="p360-hc-dot"></span>1 · Seguridad</button>
      <button data-hc-goto="medical"><span class="p360-hc-dot"></span>2 · Salud médica</button>
      <div class="p360-hc-progress"></div></nav>
      <div class="p360-hc-main">
        <section class="p360-hc-band" id="p360-hc-safety" tabindex="-1"><span class="p360-hc-num">1</span></section>
        <section class="p360-hc-band" id="p360-hc-medical" tabindex="-1"><span class="p360-hc-num">2</span></section>
        <footer class="p360-hc-footer"></footer></div></div>`);
  await page.addScriptTag({ content: tabs });
  await page.evaluate(() => window.SmylHistoryTabs.attach(document.getElementById('host')));
  const visible = () => page.$$eval('.p360-hc-band', (n) => n.filter((b) => getComputedStyle(b).display !== 'none').map((b) => b.id));
  assert.deepEqual(await visible(), ['p360-hc-safety']);
  // Dos módulos agregan su sección con el mismo número (el error que se veía: dos «6»).
  await page.evaluate(() => {
    const main = document.querySelector('.p360-hc-main'), idx = document.querySelector('.p360-hc-index'), foot = main.querySelector('footer');
    for (const [k, t] of [['consents', 'Consentimientos'], ['privacy', 'Privacidad y datos']]) {
      const s = document.createElement('section'); s.className = 'p360-hc-band'; s.id = 'p360-hc-' + k;
      s.innerHTML = '<span class="p360-hc-num">3</span>'; main.insertBefore(s, foot);
      const b = document.createElement('button'); b.dataset.hcGoto = k; b.innerHTML = '<span class="p360-hc-dot"></span>3 · ' + t; idx.insertBefore(b, idx.querySelector('.p360-hc-progress'));
    }
  });
  await page.waitForTimeout(100);
  assert.deepEqual(await page.$$eval('.p360-hc-index button', (n) => n.map((b) => b.textContent)), ['1 · Seguridad', '2 · Salud médica', '3 · Consentimientos', '4 · Privacidad y datos']);
  assert.deepEqual(await page.$$eval('.p360-hc-num', (n) => n.map((b) => b.textContent)), ['1', '2', '3', '4']);
  await page.click('[data-hc-goto="privacy"]');
  assert.deepEqual(await visible(), ['p360-hc-privacy']);
  assert.equal(await page.getAttribute('[data-hc-goto="privacy"]', 'aria-current'), 'true');
  assert.equal(await page.getAttribute('[data-hc-goto="safety"]', 'aria-current'), null);
  // «Ver pendientes» (fuera del índice) cambia de sección igual.
  await page.evaluate(() => { const b = document.createElement('button'); b.dataset.hcJump = 'medical'; b.id = 'jump'; document.getElementById('host').prepend(b); });
  await page.click('#jump');
  assert.deepEqual(await visible(), ['p360-hc-medical']);
  } finally { await browser.close(); }
});

test('se publica con versiones, SW y copias móviles', () => {
  const app = readFileSync(new URL('app.html', root), 'utf8'), sw = readFileSync(new URL('sw.js', root), 'utf8');
  assert.match(app, /smyl-history-tabs\.js\?v=6/);
  assert.match(sw, /smyl-history-tabs\.js\?v=6/);
  assert.match(readFileSync(new URL('smyl-patient-360.js', root), 'utf8'), /SmylHistoryTabs\.attach\(host\)/);
});

test('contacto y notas va al final, el menú cuenta pendientes y «Más» se cierra solo', { skip: !chromium && 'Playwright no está instalado' }, async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage(); page.setDefaultTimeout(5000);
  try {
    const row = (state, n) => `<div class="p360-hc-row" data-state="${state}"${n ? ` data-count="${n}"` : ''}></div>`;
    await page.setContent(`<style>.p360-hc-band.is-tab-hidden{display:none!important}</style>
      <div id="host"><details class="p360-hc-more" open><summary>Más</summary><div class="p360-hc-more-menu"><button id="item">Historial</button></div></details>
      <button id="outside">fuera</button>
      <nav class="p360-hc-index">
        <button data-hc-goto="admin"><span class="p360-hc-dot"></span>1 · Contacto y notas</button>
        <button data-hc-goto="safety"><span class="p360-hc-dot"></span>2 · Seguridad</button>
        <button data-hc-goto="medical"><span class="p360-hc-dot"></span>3 · Salud médica</button><div class="p360-hc-progress"></div></nav>
      <div class="p360-hc-main">
        <section class="p360-hc-band" id="p360-hc-admin"><span class="p360-hc-num">1</span>${row('empty')}</section>
        <section class="p360-hc-band" id="p360-hc-safety"><span class="p360-hc-num">2</span>${row('alert')}</section>
        <section class="p360-hc-band" id="p360-hc-medical"><span class="p360-hc-num">3</span>${row('pending', 3)}${row('pending')}</section>
        <footer class="p360-hc-footer"></footer></div></div>`);
    await page.addScriptTag({ content: tabs });
    await page.evaluate(() => window.SmylHistoryTabs.attach(document.getElementById('host')));
    assert.deepEqual(await page.$$eval('.p360-hc-band', (n) => n.map((b) => b.id)), ['p360-hc-safety', 'p360-hc-medical', 'p360-hc-admin']);
    assert.deepEqual(await page.$$eval('.p360-hc-index button', (n) => n.map((b) => b.lastChild.nodeValue)), ['1 · Seguridad', '2 · Salud médica', '3 · Contacto y notas']);
    assert.equal(await page.textContent('[data-hc-goto="medical"] .p360-hc-count'), '4', 'cuenta la fila agrupada por su número real');
    assert.equal(await page.$('[data-hc-goto="safety"] .p360-hc-count'), null, 'sin pendientes no hay contador');
    await page.click('#item');
    assert.equal(await page.getAttribute('.p360-hc-more', 'open'), null, 'al elegir una acción el menú se cierra');
    await page.evaluate(() => document.querySelector('.p360-hc-more').setAttribute('open', ''));
    await page.click('#outside');
    assert.equal(await page.getAttribute('.p360-hc-more', 'open'), null, 'un clic fuera lo cierra');
  } finally { await browser.close(); }
});

test('en celular la tira de secciones queda bajo la barra superior y desliza a la activa', () => {
  const css = readFileSync(new URL('smyl-patient-360.css', root), 'utf8');
  assert.match(css, /@media\(max-width:768px\)\{\s*\.p360-hc-index\{top:62px;scroll-snap-type:x proximity/);
  assert.match(tabs, /scrollIntoView\(\{ inline: 'center', block: 'nearest' \}\)/);
});

test('«Por confirmar» solo existe con propuestas y trae su aviso; Exploración queda junto a Antecedentes', { skip: !chromium && 'Playwright no está instalado' }, async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage(); page.setDefaultTimeout(5000);
  try {
    await page.setContent(`<style>.p360-hc-band.is-tab-hidden{display:none!important}</style>
      <div id="host"><nav class="p360-hc-index">
        <button data-hc-goto="safety"><span class="p360-hc-dot"></span>1 · Seguridad</button>
        <button data-hc-goto="proposals" hidden><span class="p360-hc-dot"></span>Por confirmar</button>
        <button data-hc-goto="admin"><span class="p360-hc-dot"></span>2 · Contacto y notas</button>
        <button data-hc-goto="exploration" class="btn"><span class="p360-hc-dot"></span>3 · Exploración</button>
        <button data-hc-goto="background"><span class="p360-hc-dot"></span>4 · Antecedentes</button><div class="p360-hc-progress"></div></nav>
      <div class="p360-hc-main">
        <section class="p360-hc-band" id="p360-hc-safety"><span class="p360-hc-num">1</span></section>
        <section class="p360-hc-band" id="p360-hc-proposals" hidden></section>
        <section class="p360-hc-band" id="p360-hc-admin"><span class="p360-hc-num">2</span></section>
        <section class="p360-hc-band" id="p360-hc-exploration"><span class="p360-hc-num">3</span></section>
        <section class="p360-hc-band" id="p360-hc-background"><span class="p360-hc-num">4</span></section>
        <footer class="p360-hc-footer"></footer></div></div>`);
    await page.addScriptTag({ content: tabs });
    await page.evaluate(() => window.SmylHistoryTabs.attach(document.getElementById('host')));
    const labels = () => page.$$eval('.p360-hc-index button', (n) => n.filter((b) => !b.hidden).map((b) => b.lastChild.nodeValue));
    assert.deepEqual(await labels(), ['1 · Seguridad', '2 · Antecedentes', '3 · Exploración', '4 · Contacto y notas'], 'sin propuestas no hay «Por confirmar» y Exploración va junto a Antecedentes');
    assert.equal(await page.$eval('[data-hc-goto="exploration"]', (b) => b.className), '', 'los botones del índice no arrastran clases ajenas');
    // Llegan propuestas: la sección se muestra (atributo hidden) y entra al menú con su contador.
    await page.evaluate(() => { const b = document.getElementById('p360-hc-proposals'); b.innerHTML = '<div class="p360-enc-prop"></div><div class="p360-enc-prop"></div>'; b.hidden = false; });
    await page.waitForFunction(() => !document.querySelector('[data-hc-goto="proposals"]').hidden);
    assert.deepEqual(await labels(), ['1 · Seguridad', '2 · Por confirmar', '3 · Antecedentes', '4 · Exploración', '5 · Contacto y notas']);
    assert.equal(await page.textContent('[data-hc-goto="proposals"] .p360-hc-count'), '2');
    await page.evaluate(() => { document.getElementById('p360-hc-proposals').hidden = true; });
    await page.waitForFunction(() => document.querySelector('[data-hc-goto="proposals"]').hidden);
  } finally { await browser.close(); }
});

test('smyl-history-tabs: la fábrica no usa el «root» del envoltorio (ReferenceError en producción)', () => {
  const fabrica = tabs.slice(tabs.indexOf('function () {'));
  assert.doesNotMatch(fabrica, /\broot\./);
  assert.match(fabrica, /globalThis\.matchMedia/);
});
