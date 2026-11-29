// Humo del orbe de MILA: abre, entiende «abre diagnóstico de …», pregunta si hay homónimos y navega.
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
    window.__spoken = [];
    window.SpeechRecognition = class { start() { window.__wakeRec = this; } stop() { if (this.onend) this.onend(); } };
    Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: class { constructor(t) { this.text = t; } }, configurable: true });
    Object.defineProperty(window, 'speechSynthesis', { value: { speak(u) { window.__spoken.push(u.text); setTimeout(() => u.onend && u.onend(), 10); }, cancel() {} }, configurable: true });
  });
  p.on('dialog', (d) => d.accept());
  await p.route('**/*', (r) => { const u = r.request().url(); if (u.includes('@supabase/supabase-js') || u.includes('/vendor/supabase-js-')) return r.fulfill({ status: 200, contentType: 'text/javascript', body: source }); return u.startsWith('http://127.0.0.1') ? r.continue() : r.abort(); });
  await p.goto(`http://127.0.0.1:${server.address().port}/app.html`, { waitUntil: 'domcontentloaded' }); await p.waitForTimeout(3500);
  const out = {};
  await p.click('#mila-orb'); out.opened = await p.isVisible('.mila-panel');
  const send = async (t) => { await p.fill('.mila-input', t); await p.press('.mila-input', 'Enter'); await p.waitForTimeout(2500); };
  const last = () => p.evaluate(() => [...document.querySelectorAll('.mila-msg-mila')].pop().textContent);
  await send('abre la agenda'); out.agenda = await p.evaluate(() => document.querySelector('.pantalla.activa').id);
  await send('ábreme diagnóstico'); out.ask = await last();
  out.chips = await p.locator('.mila-choices .mila-chip').count();
  const name = await p.evaluate(() => { const x = window.todosLosPacientes[0]; return x ? x.nombre : ''; });
  await send('diagnóstico de ' + name); out.diag = await last(); out.screen = await p.evaluate(() => document.querySelector('.pantalla.activa').id);
  await send('abre el plan'); out.ctx = await last();
  await p.evaluate(() => { window.__ai = []; window.sb.functions.invoke = async (n, o) => { window.__ai.push([n, o.body]); return { data: o.body.text.includes('debe') ? { action: 'billing', patient_query: '', reply: '' } : { action: 'none', patient_query: '', reply: '¿Qué quieres abrir?' }, error: null }; }; });
  await send('a ver cuánto me debe este'); out.ai = await last(); out.aiCalls = await p.evaluate(() => JSON.stringify(window.__ai));
  await send('algo raro'); out.unknown = await last();
  // Cita por voz con mila-intent y mila-actions simulados.
  await p.evaluate(() => {
    const d = new Date(Date.now() + 86400000); d.setHours(10, 0, 0, 0); const pad = (n) => String(n).padStart(2, '0');
    const when = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T10:00`;
    window.__act = [];
    window.sb.functions.invoke = async (n, o) => {
      if (n === 'mila-intent') return { data: { action: 'appointment', patient_query: window.todosLosPacientes[0].nombre, when: o.body.draft ? (o.body.draft.when || when) : when, service_query: 'limpieza', reply: '' }, error: null };
      window.__act.push(o.body.action);
      if (o.body.action === 'buscar_opciones_clinica') return { data: { ok: true, services: [{ id: 's1', name: 'Limpieza dental' }], branches: [{ id: 'b1', name: 'Centro', is_default: true }], professionals: [{ id: 'p1', display_name: 'Dra. Ruiz' }], professional_branches: [{ professional_id: 'p1', branch_id: 'b1' }] }, error: null };
      if (o.body.action === 'preparar_cita') return { data: { ok: true, confirmation_id: 'c1', summary: 'Crear cita: Limpieza con Dra. Ruiz.' }, error: null };
      return { data: { ok: true }, error: null };
    };
  });
  await send('agenda una cita de limpieza mañana a las 10'); out.confirm = await p.evaluate(() => (document.querySelector('.mila-confirm p') || {}).textContent);
  await p.click('.mila-chip-ok'); await p.waitForTimeout(800); out.created = await last(); out.acts = await p.evaluate(() => window.__act.join(','));
  // Voz de salida y escucha «Mila».
  await p.evaluate(() => window.SmylMilaDock.open());
  await p.click('.mila-voice'); await p.click('.mila-wake');
  out.wakeOn = await p.evaluate(() => document.getElementById('smyl-mila-dock').classList.contains('is-wake'));
  await p.evaluate(() => { const hit = (t) => window.__wakeRec.onresult({ resultIndex: 0, results: [Object.assign([{ transcript: t }], { isFinal: true })] }); hit('ruido de fondo sin la palabra'); });
  await p.waitForTimeout(300); const before = await p.evaluate(() => document.querySelector('.pantalla.activa').id);
  await p.evaluate(() => window.__wakeRec.onresult({ resultIndex: 0, results: [Object.assign([{ transcript: 'Mila, abre la agenda' }], { isFinal: true })] }));
  await p.waitForTimeout(1500);
  out.ignored = before !== 'p-agenda'; out.woke = await p.evaluate(() => document.querySelector('.pantalla.activa').id); out.spoken = await p.evaluate(() => window.__spoken.slice(-1)[0]);

  await p.evaluate(() => window.SmylMilaDock.open());
  await send('dictar conclusión de ' + name); await p.waitForTimeout(6000); out.impr = await last();
  await send('subir radiografía'); await p.waitForTimeout(5000); out.radio = await last();
  await send('entrevista'); await p.waitForTimeout(3000); out.interview = await last();
  if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT });
  console.log(JSON.stringify(out, null, 1)); await b.close(); server.close();
})().catch((e) => { console.error(e); process.exit(1); });
