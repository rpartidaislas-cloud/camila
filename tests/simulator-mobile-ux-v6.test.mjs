import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const html = fs.readFileSync('simulacion-rapida.html', 'utf8');
const studio = fs.readFileSync('smyl-studio.js', 'utf8');
const css = fs.readFileSync('smyl-studio.css', 'utf8');
const sw = fs.readFileSync('sw.js', 'utf8');

test('the quick objective step offers three distinct contracts and never rewrites veneers into combined', () => {
  assert.match(html, /data-quick-objective="veneers"/);
  assert.match(html, /data-quick-objective="alignment"/);
  assert.match(html, /data-quick-objective="combined"/);
  assert.doesNotMatch(studio, /initialDesign\.mode==='veneers'.*mode:'combined'/);
});

test('photo preparation exposes two primary controls and moves edits into one menu', () => {
  assert.match(studio, /photoMenu\.id='flow-photo-actions-menu'/);
  assert.match(studio, /Añadir otra foto/);
  assert.match(studio, /Reencuadrar/);
  assert.match(studio, /Reemplazar/);
  assert.match(studio, /Restaurar original/);
  assert.match(studio, /Quitar foto/);
  assert.doesNotMatch(studio, /flow-photo-notice/);
  assert.match(css, /\.flow-photo-actions-popover/);
});

test('result action saves first and shares only after confirmation', () => {
  assert.doesNotMatch(studio, /Guardar o compartir/);
  assert.match(studio, /Guardar en su perfil/);
  // Fase 5: compartir es una acción aparte y NO exige guardar; guardar sigue en «Guardar en su perfil».
  assert.match(studio, /id="flow-result-share">Compartir/);
  assert.match(studio, /await window\.guardarCaso\(\)/);
  assert.match(studio, /await window\.SmylShare\.shareFile/);
  assert.match(html, /smyl:case-saved/);
  assert.match(html, /async function compartirResultadoGuardado\(\)/);
});

test('result views remain visible and explain how to add another photo', () => {
  assert.match(studio, /OTRAS FOTOS/);
  assert.match(studio, /flow-result-views-head/);
  assert.match(studio, /Toca una foto para verla/);
  assert.match(html, /class="res-view-card" aria-pressed=/);
  assert.match(css, /\.flow-result-section-head small/);
});

test('comparison preserves vertical page scrolling on mobile', () => {
  assert.match(html, /touch-action:pan-y pinch-zoom/);
  assert.match(html, /compareTouch\.axis=Math\.abs\(dx\)>Math\.abs\(dy\)\*1\.15\?'x':'y'/);
  assert.match(html, /if\(compareTouch\.axis==='y'\)\{drag=false;compareTouch=null;return;\}/);
  assert.match(css, /#ba-wrap\{touch-action:pan-y pinch-zoom!important;overscroll-behavior:auto!important\}/);
});

test('studio assets are cache-busted together', () => {
  assert.match(html, /smyl-studio\.css\?v=33/);
  assert.match(html, /smyl-studio\.js\?v=38/);
  assert.match(sw, /simulator-ux-v6/);
  assert.match(sw, /shade-compare-v9/);
  assert.match(sw, /bleach-bl-v10/);
  assert.match(sw, /result-views-v11/);
  assert.match(sw, /smyl-studio\.css\?v=33/);
  assert.match(sw, /smyl-studio\.js\?v=38/);
});

test('mobile tone selection compares VITA Classical, VITA Bleached (0M1–0M3) and exactly four Ivoclar BL shades in stacked rows', () => {
  assert.match(studio, /'flow-vita-'\+entry\.row\+'-track'/);
  assert.match(studio, /row:'vitableached'/);
  assert.match(studio, /window\.BLEACH_BL_SHADES/);
  assert.match(html, /var BLEACH_BL_SHADES = \[[\s\S]*?code:'BL1'[\s\S]*?code:'BL2'[\s\S]*?code:'BL3'[\s\S]*?code:'BL4'[\s\S]*?\n\];/);
  assert.doesNotMatch(studio, /VITA_BLEACHEDGUIDE\|\|\[\]\)\.concat/);
  assert.match(css, /\.flow-shade-comparison\{display:grid/);
  assert.match(css, /@media\(max-width:680px\)[\s\S]*?\.smyl-organized \.flow-shade-row \.flow-vita-card\{flex-basis:100px/);
  assert.match(css, /\.smyl-organized \.flow-shade-row \.flow-vita-card\.selected\{[^}]*box-shadow:none;transform:none/);
});

test('Capacitor receives the same simulator experience', () => {
  for (const file of ['simulacion-rapida.html', 'smyl-studio.js', 'smyl-studio.css', 'sw.js']) {
    assert.equal(fs.readFileSync(`mobile/www/${file}`, 'utf8'), fs.readFileSync(file, 'utf8'));
  }
});
