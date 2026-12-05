// Humo de navegador del simulador de fase 5: recorrido de TRES pasos con Supabase simulado (tests/qa/fake-supabase.js) y fotos sintéticas.
// Comprueba: paso 1 (foto) → paso 2 («¿Qué quieres ver?», una sola pantalla) → llega a generar en ≤ 4 toques en un caso típico
// (con foto, tarjeta y «Ver mi nueva sonrisa»), el interruptor «También alinear mis dientes» (combined), que con «Verlos alineados» no hay color,
// que «Más tonos» abre el carrusel profesional con las escalas rotuladas aparte y que no hay desbordes en 390, 820 y 1440 px.
//   NODE_PATH=$(npm root -g) node tests/qa/simulador-tres-pasos-smoke.cjs      (requiere Playwright y Chromium)
// Sale con código 1 si algo falla. Con SMYL_SHOTS=/carpeta guarda capturas (no se suben al repositorio).
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.resolve(__dirname, '..', '..'), shots = process.env.SMYL_SHOTS || '';
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.webp': 'image/webp' };
const server = http.createServer((req, res) => {
  const f = path.join(root, decodeURIComponent(req.url.split('?')[0]));
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
});
const fake = fs.readFileSync(path.join(__dirname, 'fake-supabase.js'), 'utf8');
let failures = 0;
const check = (ok, label) => { console.log((ok ? 'ok   ' : 'FALLA') + ' ' + label); if (!ok) failures++; };

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port, browser = await chromium.launch();
  for (const [w, h] of [[390, 2400], [820, 2000], [1440, 1500]]) {
    const page = await browser.newPage({ viewport: { width: w, height: h } });
    await page.route('**/*', (r) => { const u = r.request().url(); if (u.includes('@supabase/supabase-js')) return r.fulfill({ status: 200, contentType: 'text/javascript', body: fake }); return u.startsWith('http://127.0.0.1') ? r.continue() : r.abort(); });
    await page.goto(`http://127.0.0.1:${port}/simulacion-rapida.html`, { waitUntil: 'load' });
    await page.waitForTimeout(2500);
    await page.addStyleTag({ content: '#dentist-login-overlay,#resume-overlay,.install-banner{display:none!important}' });
    await page.evaluate(() => { CFG.tenantConfig = { nombre: 'Clínica de prueba' }; show('s-intro'); });
    // Foto sintética (no es un paciente).
    const jpeg = await page.evaluate(() => { const c = document.createElement('canvas'); c.width = 800; c.height = 1000; const x = c.getContext('2d'); x.fillStyle = '#c9a58f'; x.fillRect(0, 0, 800, 1000); x.fillStyle = '#7d3434'; x.beginPath(); x.ellipse(400, 640, 220, 100, 0, 0, 7); x.fill(); x.fillStyle = '#efe6d2'; for (let i = 0; i < 6; i++) x.fillRect(240 + i * 53, 590, 48, 90); return c.toDataURL('image/jpeg', .9).split(',')[1]; });
    fs.mkdirSync('/tmp/smyl-qa5', { recursive: true });
    const file = '/tmp/smyl-qa5/foto-sintetica.jpg'; fs.writeFileSync(file, Buffer.from(jpeg, 'base64'));
    // «Generar» queda registrado, no llama a ningún servicio.
    await page.evaluate(() => { window.__generated = 0; window.confirmarConfiguracionRapida = async () => { window.__generated++; }; });
    let taps = 0;
    const tap = async (sel) => { await page.click(sel); taps++; };
    await tap('.flow-home .flow-primary');                     // 1 · Crear simulación
    check(await page.evaluate(() => document.getElementById('quick-config-title').textContent) === 'Empieza con una fotografía', `${w}: paso 1 visible`);
    await page.click('.flow-guided-photo-actions .flow-secondary'); taps++;   // 2 · Elegir archivo (abre el selector del sistema)
    await page.setInputFiles('#flow-upload', file);            // elegir el archivo no es un toque en la app
    await page.waitForFunction(() => !document.getElementById('flow-stage-want').hidden, null, { timeout: 8000 });
    check(true, `${w}: al subir la foto pasa solo al paso 2`);
    const step2 = await page.evaluate(() => ({ title: document.getElementById('quick-config-title').textContent, cards: [...document.querySelectorAll('#quick-objective-options .flow-visual-choice')].filter((b) => !b.hidden).map((b) => b.querySelector('strong').textContent), mode: S.smileDesign.mode, tones: [...document.querySelectorAll('.flow-simple-tone strong')].map((b) => b.textContent), line: document.getElementById('flow-confirm-line').textContent, cta: document.getElementById('flow-generate').textContent, scrollW: document.documentElement.scrollWidth }));
    check(step2.title === '¿Qué quieres ver?', `${w}: título del paso 2`);
    check(JSON.stringify(step2.cards) === JSON.stringify(['Aclarar mis dientes', 'Verlos alineados', 'Diseñar mi sonrisa']), `${w}: tres tarjetas`);
    check(step2.mode === 'whitening', `${w}: por defecto NO fuerza alineación (${step2.mode})`);
    check(JSON.stringify(step2.tones) === JSON.stringify(['Natural', 'Blanco', 'Muy blanco']), `${w}: tres círculos de color`);
    check(step2.cta === 'Ver mi nueva sonrisa' && /^Aclarar · Blanco · dientes de arriba$/.test(step2.line), `${w}: un solo botón y línea de confirmación («${step2.line}»)`);
    check(step2.scrollW <= w, `${w}: sin desborde horizontal (${step2.scrollW})`);
    await tap('[data-quick-objective="veneers"]');            // 3 · tarjeta (opcional)
    await tap('#flow-generate');                               // 4 · Ver mi nueva sonrisa
    check(await page.evaluate(() => window.__generated) === 1, `${w}: llegó a generar`);
    check(taps <= 4, `${w}: toques hasta generar = ${taps} (≤ 4)`);
    // interruptor, alineado y «Más tonos»
    await page.click('.flow-switch-track');
    check(await page.evaluate(() => S.smileDesign.mode) === 'combined', `${w}: «También alinear mis dientes» → combined`);
    await page.click('.flow-switch-track');
    check(await page.evaluate(() => S.smileDesign.mode) === 'veneers', `${w}: apagarlo vuelve a carillas`);
    await page.click('[data-quick-objective="alignment"]');
    check(await page.evaluate(() => document.getElementById('flow-color-section').hidden) === true, `${w}: «Verlos alineados» no muestra color`);
    await page.click('[data-quick-objective="whitening"]');
    await page.click('#flow-more-tones');
    const rows = await page.evaluate(() => [...document.querySelectorAll('#flow-tone-group .flow-shade-row-head strong')].map((e) => e.textContent));
    check(JSON.stringify(rows) === JSON.stringify(['VITA Classical (A1–D4)', 'VITA Bleached (0M1–0M3)', 'Ivoclar BL (BL1–BL4)']), `${w}: escalas rotuladas por separado`);
    await page.click('[data-simple-tone="verywhite"]');
    check(await page.evaluate(() => S.vitaTone) === '0M1', `${w}: «Muy blanco» usa la referencia 0M1`);
    if (shots) await page.screenshot({ path: path.join(shots, `tres-pasos-${w}.png`) });
    await page.close();
  }
  await browser.close(); server.close();
  if (failures) { console.error(failures + ' comprobaciones fallaron'); process.exit(1); }
  console.log('Simulador de tres pasos: todo bien');
})().catch((e) => { console.error(e); process.exit(1); });
