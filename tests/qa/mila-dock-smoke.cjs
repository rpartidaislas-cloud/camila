// Humo de MILA (orbe solo para celular, tipo Siri): oculto en pantallas grandes; en celular se abre, escucha, entiende, responde en voz,
// pregunta lo que falta, prepara una cita con confirmación y se cierra sola. Reconocimiento, síntesis y funciones simulados.
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..', '..');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const server = http.createServer((req, res) => { let p = decodeURIComponent(req.url.split('?')[0]); if (p === '/') p = '/app.html'; const f = path.join(root, p); if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); } res.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(res); });
(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const b = await chromium.launch(); const p = await (await b.newContext({ serviceWorkers: 'block', viewport: { width: 1400, height: 900 } })).newPage();
  const source = fs.readFileSync(path.join(root, 'tests/qa/fake-supabase-agenda.js'), 'utf8');
  await p.addInitScript(() => {
    window.__spoken = []; window.__starts = 0;
    window.SpeechRecognition = class { start() { window.__starts++; window.__rec = this; if (this.onstart) this.onstart(); } stop() { if (this.onend) this.onend(); } };
    Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: class { constructor(t) { this.text = t; } }, configurable: true });
    Object.defineProperty(window, 'speechSynthesis', { value: { speak(u) { window.__spoken.push(u.text); if (u.onstart) u.onstart(); setTimeout(() => u.onend && u.onend(), 20); }, cancel() {} }, configurable: true });
  });
  await p.route('**/*', (r) => { const u = r.request().url(); if (u.includes('@supabase/supabase-js') || u.includes('/vendor/supabase-js-')) return r.fulfill({ status: 200, contentType: 'text/javascript', body: source }); return u.startsWith('http://127.0.0.1') ? r.continue() : r.abort(); });
  await p.goto(`http://127.0.0.1:${server.address().port}/app.html`, { waitUntil: 'domcontentloaded' }); await p.waitForTimeout(3500);
  const out = {};
  out.desktopOrbVisible = await p.isVisible('#mila-orb');                       // en pantalla grande no se muestra
  await p.setViewportSize({ width: 390, height: 844 }); await p.waitForTimeout(500);
  out.phoneOrbVisible = await p.isVisible('#mila-orb');
  const say = (t) => p.evaluate((x) => { const r = window.__rec; r.onresult({ results: [Object.assign([{ transcript: x }], { isFinal: true })] }); if (r.onend) r.onend(); }, t);
  const msg = () => p.evaluate(() => { const e = [...document.querySelectorAll('.mila-msg')].pop(); return e ? e.textContent : ''; });
  const screen = () => p.evaluate(() => document.querySelector('.pantalla.activa').id);
  // 1) tocar el orbe → escucha de inmediato
  await p.click('#mila-orb'); await p.waitForTimeout(300);
  out.sheetOpen = await p.isVisible('.mila-sheet'); out.listening = await p.evaluate(() => document.getElementById('smyl-mila-dock').classList.contains('st-listening'));
  // 2) «abre la agenda» por voz
  await say('abre la agenda'); await p.waitForTimeout(1500);
  out.agenda = await screen(); out.caption = await p.textContent('.mila-caption'); out.spoken = await p.evaluate(() => window.__spoken.slice(-1)[0]);
  // 3) sin paciente: pregunta y vuelve a escuchar sola
  await p.evaluate(() => window.SmylMilaDock.ask('ábreme diagnóstico')); await p.waitForTimeout(1500);
  out.ask = await msg(); out.starts = await p.evaluate(() => window.__starts); out.askChips = await p.locator('.mila-choices .mila-chip').count();
  await p.click('.mila-choices .mila-chip'); await p.waitForTimeout(8000);
  out.diag = await msg(); out.screen = await screen();
  // 4) cita por voz con confirmación (funciones simuladas)
  await p.evaluate(() => {
    const d = new Date(Date.now() + 86400000); const pad = (n) => String(n).padStart(2, '0');
    const when = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T10:00`;
    window.__act = [];
    window.sb.functions.invoke = async (n, o) => {
      if (n === 'mila-intent') return { data: { action: 'appointment', patient_query: window.todosLosPacientes[0].nombre, when, service_query: 'limpieza', reply: '' }, error: null };
      window.__act.push(o.body.action);
      if (o.body.action === 'buscar_opciones_clinica') return { data: { ok: true, services: [{ id: 's1', name: 'Limpieza dental' }], branches: [{ id: 'b1', name: 'Centro', is_default: true }], professionals: [{ id: 'p1', display_name: 'Dra. Ruiz' }], professional_branches: [{ professional_id: 'p1', branch_id: 'b1' }] }, error: null };
      if (o.body.action === 'preparar_cita') return { data: { ok: true, confirmation_id: 'c1', summary: 'Crear cita: Limpieza con Dra. Ruiz.' }, error: null };
      return { data: { ok: true }, error: null };
    };
    window.SmylMilaDock.ask('agenda una cita de limpieza mañana a las 10');
  });
  await p.waitForTimeout(2500);
  out.confirm = await p.evaluate(() => (document.querySelector('.mila-confirm p') || {}).textContent);
  await p.click('.mila-chip-ok'); await p.waitForTimeout(800);
  out.created = await msg(); out.acts = await p.evaluate(() => window.__act.join(','));
  // 5) la hoja se cierra sola cuando no espera nada
  await p.waitForTimeout(9500); out.autoClosed = !(await p.isVisible('.mila-sheet'));
  if (process.env.SHOT) { await p.click('#mila-orb'); await p.waitForTimeout(300); await p.screenshot({ path: process.env.SHOT }); }
  console.log(JSON.stringify(out, null, 1)); await b.close(); server.close();
})().catch((e) => { console.error(e); process.exit(1); });
