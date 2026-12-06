// SMYL Asistente: encabezado discreto, herramientas contextuales y cinco áreas.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { assertAssetVersionAtLeast } from './helpers/asset-version.mjs';

const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const conn = read("smyl-connections.js");
const nav = read("smyl-navigation.js");
const css = read("smyl-navigation.css");
const ia = read("smyl-ia-interruptor.js");

test("el encabezado no duplica chips ni score y los estados permanecen en la revisión", () => {
  assert.match(conn, /<h2 id="lana-training-title">SMYL Asistente<\/h2>/);
  assert.doesNotMatch(conn, /<div class="connections-training-bar"/);
  assert.doesNotMatch(conn, /data-assistant-(?:ia|channels|level)(?:[=\s>])/);
  assert.doesNotMatch(conn, /<[^>]+data-training-score/);
  for (const selector of ['data-training-state', 'data-training-version']) assert.ok(conn.includes(selector), selector);
  assert.match(conn, /assistantReviewMeta|data-assistant-review-meta/);
});

test("el autollenado conserva sus dos acciones y permisos sin depender de chips", () => {
  for (const selector of ['data-autofill', 'data-autofill-redo']) assert.ok(conn.includes(selector), selector);
  assert.match(conn, /assistantImport|data-assistant-import/);
  assert.match(conn, /state\.status && state\.status\.connected && state\.status\.can_manage && state\.trainingLoaded && !state\.autofillBusy/);
  assert.match(conn, /event\.target\.closest\('\[data-autofill\]'\)/);
  assert.match(conn, /event\.target\.closest\('\[data-autofill-redo\]'\)/);
  assert.match(conn, /window\.confirm\('Esto vuelve a llenar los campos autollenables/);
});

test("el módulo del interruptor expone un resumen sin datos internos y avisa cuando carga", () => {
  assert.match(ia, /function summary\(\)/);
  assert.match(ia, /summary: summary/);
  const fn = ia.slice(ia.indexOf("function summary()"), ia.indexOf("window.SmylIaInterruptor"));
  assert.doesNotMatch(fn, /motivo|cambiado|tenant/, "el resumen no expone motivo ni autor");
  assert.match(ia, /renderBanner\(\);\n    window\.dispatchEvent\(new CustomEvent\('smyl:ia-interruptor-changed'\)\);/);
});

test("el mismo interruptor conserva su slot y el hero general se oculta sólo dentro del asistente", () => {
  assert.doesNotMatch(nav, /trainingBar\.after\(iaSlot\)/);
  assert.match(nav, /shell\.dataset\.connectionsActive = name;/);
  assert.match(css, /\.connections-shell\[data-connections-active=assistant\] \.connections-hero\{display:none(?:!important)?\}/);
  // El slot literal sigue en el markup (lo monta smyl-ia-interruptor.js).
  assert.match(conn, /<div data-ia-interruptor-slot><\/div>/);
});

test("el espacio profesional reúne cinco áreas y la misma prueba, con revisión y publicación separadas", () => {
  for (const title of ['Información', 'Respuestas', 'Materiales', 'Comportamiento', 'Probar en chat']) assert.ok(conn.includes("title: '" + title + "'"));
  assert.match(conn, /nav\.setAttribute\('role', 'tablist'\)/);
  assert.match(conn, /window\.SmylMediaReplies\.mountLibrary/);
  assert.match(nav, /window\.SmylConnections\.connectAssistantPreview\(preview\)/);
  const base = read("smyl-connections.css");
  assert.match(base, /\.assistant-section-tabs\{[^}]*display:flex[^}]*overflow-x:auto/);
  assert.match(base, /\.assistant-workspace \[data-train-steps\]/, 'el recorrido anterior se conserva como contrato, sin duplicar la navegación visible');
  assert.match(base, /\.assistant-workspace\[data-assistant-section=information\] \[data-train-step="3"\]/);
  assert.match(base, /@media\(max-width:760px\)/);
  assert.match(base, /container:assistant-tabs \/ inline-size/);
  assert.match(base, /@container assistant-tabs \(max-width:480px\)/);
  assert.match(base, /@container assistant-tabs \(max-width:278px\)/);
  assert.match(base, /input\[type=checkbox\]\{flex:0 0 18px/, 'la casilla conserva su tamaño con textos largos');
  assert.match(base, /\[data-lana-training-form\]:not\(\[data-step="6"\]\) \[data-validate-training\]/);
  assert.doesNotMatch(conn, /<[^>]+data-training-score/);
});

test("copia móvil y versiones de caché", () => {
  for (const f of ["smyl-connections.js", "smyl-navigation.js", "smyl-navigation.css", "smyl-ia-interruptor.js"]) assert.equal(read(`mobile/www/${f}`), read(f), f);
  for (const base of ["", "mobile/www/"]) {
    assertAssetVersionAtLeast(read(`${base}app.html`), 'smyl-navigation.js', 37);
    assertAssetVersionAtLeast(read(`${base}app.html`), 'smyl-navigation.css', 15);
    assertAssetVersionAtLeast(read(`${base}sw.js`), 'smyl-navigation.js', 37);
    assertAssetVersionAtLeast(read(`${base}sw.js`), 'smyl-connections.js', 34); assert.match(read(`${base}sw.js`), /smyl-connections\.js\?v=\d+&media=1/);
  }
});
