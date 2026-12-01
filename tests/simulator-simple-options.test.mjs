import assert from 'node:assert/strict';
import fs from 'node:fs';

const studio = fs.readFileSync('smyl-studio.js', 'utf8');
const css = fs.readFileSync('smyl-studio.css', 'utf8');
const html = fs.readFileSync('simulacion-rapida.html', 'utf8');

// Fase 5: tres tarjetas (Aclarar · Alineados · Diseñar) conservan los cuatro modos del motor:
// «También alinear mis dientes» cambia «Diseñar mi sonrisa» a combined.
for (const objective of ['whitening', 'alignment', 'veneers']) {
  assert.match(studio, new RegExp(`${objective}:\\[`));
}
assert.match(studio, /flow-also-align/);
assert.match(studio, /seleccionarObjetivoRapido\(this\.checked\?'combined':'veneers'/);
assert.match(studio, /if\(!copy\)\{b\.hidden=true;return;\}/);
assert.match(studio, /window\.abrirConfiguracionRapida\(\)/);

// Los tonos simples salen de UNA constante; el carrusel profesional (VITA Classical, VITA Bleached 0M1–0M3 e Ivoclar BL BL1–BL4)
// queda detrás de «Más tonos» y ya no es un paso obligatorio.
assert.doesNotMatch(studio, /patientToneChoices/);
assert.match(studio, /var SIMPLE_TONES=\[/);
assert.match(studio, /Más tonos/);
assert.match(studio, /flow-shade-comparison/);
assert.match(studio, /flow-shade-row/);
assert.match(studio, /VITA Bleached \(0M1–0M3\)/);
assert.match(studio, /Ivoclar BL \(BL1–BL4\)/);
assert.doesNotMatch(studio, /Bleaches/);
assert.match(studio, /data-shade-step/);
assert.match(studio, /Cambiar color/);
assert.match(studio, /openToneSelection/);
assert.match(studio, /S\.vitaTone=simpleToneDefaultCode\(\)/);
const vitaBlock = html.match(/var VITA_CLASSICAL = \[([\s\S]*?)\n\];/);
assert.ok(vitaBlock, 'VITA Classical source should remain available');
assert.deepEqual(
  [...vitaBlock[1].matchAll(/\{code:'([^']+)'/g)].map((match) => match[1]),
  ['B1','A1','B2','D2','A2','C1','C2','D4','A3','D3','B3','A3.5','B4','C3','A4','C4']
);
assert.match(css, /\.flow-vita-shell/);
assert.match(css, /one continuous navy studio/);
assert.match(css, /no white UI surfaces and one canonical photo entry step/);
assert.match(studio, /photoWorkspace\.hidden=!primary/);
assert.match(studio, /classList\.toggle\('photo-first',!primary\)/);

// Tres pasos: Foto · ¿Qué quieres ver? · Resultado. Sin pasos separados de Cambio/Zona/Claridad ni «Revisión».
assert.match(studio, /guidedStage=0/);
assert.match(studio, /function renderProgressive\(\)/);
for (const stage of ['photo', 'want']) {
  assert.match(studio, new RegExp(`flow-stage-${stage}`));
}
for (const gone of ['flow-stage-objective', 'flow-stage-arch', 'flow-stage-review', 'data-edit-stage']) assert.doesNotMatch(studio, new RegExp(gone));
assert.match(studio, /flow-progress-track/);
assert.match(css, /\.flow-progress-track/);
assert.match(css, /\.flow-simple-tone/);
assert.match(studio, /flow-photo-coach/);
assert.match(studio, /icons\/ui\/smyl-face-capture-guide-v2\.webp/);
assert.doesNotMatch(studio, /flow-coach-frame/);
assert.match(studio, /flow-photo-readiness/);
assert.match(studio, /flow-result-modes/);
assert.match(studio, /data-result-mode/);
assert.doesNotMatch(studio, /EXPLORA OTRA VERSIÓN/);
assert.match(studio, /flow-result-dock/);
assert.match(css, /\.flow-result-intro/);
assert.match(css, /\.flow-result-variant/);
assert.match(css, /One visual policy/);

assert.match(html, /smyl-studio\.css\?v=33/);
assert.match(html, /smyl-studio\.js\?v=36/);

console.log('SMYL simulator: progressive guidance and patient-friendly choices are verified');
