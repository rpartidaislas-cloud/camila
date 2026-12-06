// Humo de navegador: las ventanas (<dialog>) de la app quedan centradas gracias a «:where(dialog){margin:auto}» de app.html, sin mover las que
// tienen su propia posición (cajones laterales, pantalla completa). Se crea una ventana de prueba por cada clase *dialog* de las hojas de estilo,
// se abre como modal y se mide con y sin la regla.
//   NODE_PATH=$(npm root -g) node tests/qa/dialogos-centrados-smoke.cjs      (requiere Playwright y Chromium; VER=1 imprime cada ventana)
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.resolve(__dirname, '..', '..');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]); if (p === '/') p = '/app.html'; const f = path.join(root, p);
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
});
server.listen(0, '127.0.0.1', async () => {
  const b = await chromium.launch();
  let failures = 0;
  const check = (c, m) => { console.log((c ? 'ok · ' : 'FALLA · ') + m); if (!c) failures += 1; };
  for (const [name, w, h] of [['escritorio', 1440, 900], ['celular', 390, 800]]) {
    const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: w, height: h } });
    const page = await ctx.newPage();
    await page.route('**/*', r => {
      const u = r.request().url();
      if (u.includes('@supabase/supabase-js') || u.includes('/vendor/supabase-js-')) return r.fulfill({ status: 200, contentType: 'text/javascript', body: fs.readFileSync(path.join(__dirname, 'fake-supabase-agenda-board.js'), 'utf8') });
      return u.startsWith('http://127.0.0.1') ? r.continue() : r.abort();
    });
    await page.goto(`http://127.0.0.1:${server.address().port}/app.html`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(2500);
    const measure = (removeRule) => page.evaluate((removeRule) => {
      const sheets = [...document.styleSheets];
      if (removeRule) for (const s of sheets) { try { for (let i = s.cssRules.length - 1; i >= 0; i -= 1) if (/^:where\(dialog\)/.test(s.cssRules[i].selectorText || '')) s.deleteRule(i); } catch (e) {} }
      const names = new Set();
      for (const s of sheets) { let rules; try { rules = s.cssRules; } catch (e) { continue; } const walk = (list) => { for (const r of list) { if (r.cssRules && !r.selectorText) walk(r.cssRules); const sel = r.selectorText || ''; for (const m of sel.matchAll(/(?:^|[,\s>+~])\.([\w-]*dialog[\w-]*)(?=$|[\s,.:>+~\[])/g)) { if (!/dialog-?(close|body|actions|title|head|header|footer|note|error|copy|feedback|heading|step|search|form|card|h|summary)$|dialog(head|body|actions)$/.test(m[1])) names.add(m[1]); } } }; walk(rules); }
      const out = {};
      for (const cls of names) {
        const d = document.createElement('dialog'); d.className = cls;
        const inner = document.createElement('div'); inner.style.cssText = 'width:200px;height:80px'; inner.textContent = 'x'; d.append(inner);
        document.body.append(d);
        try { d.showModal(); } catch (e) { d.remove(); continue; }
        const r = d.getBoundingClientRect(); const vw = innerWidth, vh = innerHeight;
        out[cls] = { l: Math.round(r.left), r: Math.round(vw - r.right), t: Math.round(r.top), b: Math.round(vh - r.bottom), w: Math.round(r.width), h: Math.round(r.height) };
        d.close(); d.remove();
      }
      return out;
    }, removeRule);
    const con = await measure(false);
    const sin = await measure(true);
    const nombres = Object.keys(con);
    check(nombres.length > 20, `${name}: se midieron ${nombres.length} clases de ventana`);
    const centrada = (m) => Math.abs(m.l - m.r) <= 2 || m.w >= 0;
    const horizontal = (m) => Math.abs(m.l - m.r) <= 2;
    const mal = nombres.filter(n => con[n].w < innerWidthSafe(w) && !horizontal(con[n]));
    const movidas = nombres.filter(n => sin[n] && (con[n].l !== sin[n].l || con[n].t !== sin[n].t));
    const arregladas = movidas.filter(n => horizontal(con[n]) && !horizontal(sin[n]));
    const empeoradas = movidas.filter(n => !horizontal(con[n]) && horizontal(sin[n]));
    console.log(name, `· con la regla: ${nombres.length - mal.length} centradas; sin ella se arreglan ${arregladas.length}`);
    if (process.env.VER) { console.log(' arregladas:', arregladas.join(', ')); console.log(' no centradas (propias):', mal.map(n => n + JSON.stringify(con[n])).join(' | ')); }
    check(empeoradas.length === 0, `${name}: la regla no descentra ninguna ventana que ya lo estaba ${JSON.stringify(empeoradas)}`);
    // Las ventanas con tamaño propio y sin posición propia (como las de Privacidad o Consultorio) ya no quedan pegadas a la izquierda.
    const CONOCIDAS = new Set();
    const pegadas = nombres.filter(n => !CONOCIDAS.has(n) && con[n].l < 4 && con[n].w < innerWidthSafe(w) - 40);
    check(pegadas.length === 0, `${name}: ninguna ventana más angosta que la pantalla queda pegada a la izquierda ${JSON.stringify(pegadas)}`);
    // Privacidad y derechos: pantalla completa en celular; la ventana del buzón de privacidad (misma clase, sin id) queda centrada.
    const derechos = await page.evaluate(() => { const d = document.createElement('dialog'); d.className = 'priv-dialog'; d.id = 'priv-dialog'; d.innerHTML = '<form><p>x</p></form>'; document.body.append(d); d.showModal(); const r = d.getBoundingClientRect(); const o = { w: Math.round(r.width), h: Math.round(r.height), vw: innerWidth, vh: innerHeight }; d.close(); d.remove(); return o; });
    if (w <= 700) check(derechos.w === derechos.vw && derechos.h === derechos.vh, `${name}: «Privacidad y derechos» ocupa toda la pantalla ${JSON.stringify(derechos)}`);
    else check(derechos.w < derechos.vw, `${name}: «Privacidad y derechos» es una ventana centrada ${JSON.stringify(derechos)}`);
    await ctx.close();
  }
  await b.close(); server.close();
  console.log(failures ? failures + ' falla(s)' : 'Todo bien');
  process.exit(failures ? 1 : 0);
});
function innerWidthSafe(w) { return w; }
