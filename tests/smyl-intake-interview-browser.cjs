// QA en Chromium con servidor FALSO (page.route) que implementa el contrato de smyl-intake-interview.
// Datos sintéticos. Capturas en SMYL_SHOTS (opcional). No toca ningún servidor real.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const {chromium} = require('playwright');
const root = path.resolve(__dirname, '..');
const shots = process.env.SMYL_SHOTS || '';
if (shots) fs.mkdirSync(shots, {recursive: true});
const TYPES = {'.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css'};

function serve() {
  return new Promise(resolve => {
    const srv = http.createServer((req, res) => {
      const p = path.join(root, decodeURIComponent(req.url.split('?')[0]));
      if (!p.startsWith(root) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); return res.end(); }
      res.writeHead(200, {'content-type': TYPES[path.extname(p)] || 'application/octet-stream'}); res.end(fs.readFileSync(p));
    }).listen(0, '127.0.0.1', () => resolve(srv));
  });
}
const json = (route, status, body) => route.fulfill({status, contentType: 'application/json', body: JSON.stringify(body)});
const FN = '**/functions/v1/smyl-intake-interview';

// Servidor falso público: token 'tok-ok' válido; 'tok-resume' ya con contacto y consentimiento; otros: inválido.
function publicServer(page, log, opts = {}) {
  const st = {contact: null, consent: null, submitted: null};
  return page.route(FN, async route => {
    const req = route.request(); log.push({url: req.url(), method: req.method(), headers: req.headers(), body: req.postDataJSON()});
    const b = req.postDataJSON();
    if (opts.down) return json(route, 503, {ok: false, error: 'Servicio no disponible'});
    if (b.action === 'pair') {
      if (b.token === 'tok-ok' || b.token === 'tok-resume') {
        const resume = b.token === 'tok-resume';
        return json(route, 200, {ok: true, id: 'iv-1', device: 'dev-1', clinic_name: 'Clínica Demo', branch_name: 'Centro', status: 'sent', expires_at: '2026-12-11T18:00:00Z', notice_version: 'smyl-integral-2026-11-v3',
          contact: resume ? {nombre: 'Ana', apellido: 'Prueba', telefono: '5512345678', email: '', fecha_nacimiento: '1990-05-01', genero: 'femenino'} : null, consent: resume});
      }
      return json(route, 404, {ok: false, error: 'detalle interno que no debe verse'});
    }
    if (b.id !== 'iv-1' || b.device !== 'dev-1') return json(route, 403, {ok: false, error: 'No autorizado'});
    if (b.action === 'contact') {
      if (!b.contact || !b.contact.nombre || (!b.contact.telefono && !b.contact.email)) return json(route, 422, {ok: false, error: 'Falta el nombre y un teléfono o correo.'});
      st.contact = b.contact; return json(route, 200, {ok: true});
    }
    if (b.action === 'consent') {
      if (!/^[0-9a-f]{64}$/.test(b.notice_sha256 || '') || !b.notice_version) return json(route, 422, {ok: false, error: 'Consentimiento incompleto.'});
      st.consent = b; return json(route, 200, {ok: true});
    }
    if (b.action === 'submit') { st.submitted = b.answers; return json(route, 200, {ok: true}); }
    return json(route, 400, {ok: false, error: 'Acción desconocida'});
  }).then(() => st);
}

async function overflow(page) { return page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth); }
async function shot(page, name) { if (shots) await page.screenshot({path: path.join(shots, name + '.png'), fullPage: true}); }

(async () => {
  const srv = await serve(); const base = 'http://127.0.0.1:' + srv.address().port;
  const browser = await chromium.launch();
  const problems = [];
  try {
    for (const [label, vp] of [['1280', {width: 1280, height: 900}], ['390', {width: 390, height: 844}]]) {
      const ctx = await browser.newContext({viewport: vp, locale: 'es-MX'});
      // --- flujo feliz de la página pública
      let page = await ctx.newPage(); const errs = []; page.on('console', m => { if (m.type() === 'error') errs.push(m.text()); }); page.on('pageerror', e => errs.push(String(e)));
      const log = []; const st = await publicServer(page, log);
      await page.goto(base + '/entrevista-inicial.html#t=tok-ok');
      await page.waitForSelector('#v-welcome:not([hidden])');
      assert.equal(await page.evaluate(() => location.hash + location.search), '', 'el token se quita de la barra');
      assert.equal(log[0].body.token, 'tok-ok'); assert.equal(new URL(log[0].url).search, '', 'el token no va por query');
      assert.match(await page.textContent('#clinic-title'), /Clínica Demo · Centro/);
      assert.match(await page.textContent('#welcome-expiry'), /vence el/);
      assert.equal(await overflow(page), 0, 'desborde en bienvenida ' + label); await shot(page, label + '-1-bienvenida');
      await page.click('#welcome-go');
      // validación mínima
      await page.click('#contact-go'); assert.match(await page.textContent('#c-nombre-err'), /nombre/);
      assert.equal(log.filter(l => l.body.action === 'contact').length, 0);
      await page.fill('#c-nombre', 'Ana'); await page.fill('#c-apellido', 'Prueba'); await page.fill('#c-telefono', '5512345678'); await page.fill('#c-email', 'ana@example.com'); await page.fill('#c-fecha', '1990-05-01'); await page.selectOption('#c-genero', 'femenino');
      assert.equal(await overflow(page), 0, 'desborde en datos ' + label); await shot(page, label + '-2-datos');
      await page.click('#contact-go'); await page.waitForSelector('#v-notice:not([hidden])');
      assert.equal(st.contact.nombre, 'Ana'); assert.equal(st.contact.genero, 'femenino');
      assert.equal(await page.isDisabled('#notice-go'), true);
      assert.match(await page.textContent('#notice-box'), /Clínica Demo/);
      assert.equal(await overflow(page), 0, 'desborde en aviso ' + label); await shot(page, label + '-3-aviso');
      await page.check('#notice-check'); await page.click('#notice-go'); await page.waitForSelector('#v-form:not([hidden])');
      assert.equal(st.consent.notice_version, 'smyl-integral-2026-11-v3');
      const expected = await page.evaluate(() => { const t = window.SmylPrivacyNotice.render('Clínica Demo', {}).text; return crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)).then(b => Array.from(new Uint8Array(b)).map(x => x.toString(16).padStart(2, '0')).join('')); });
      assert.equal(st.consent.notice_sha256, expected, 'huella SHA-256 del texto mostrado');
      // formulario: error si faltan alergias y medicamentos
      await page.click('#form-send'); assert.match(await page.textContent('#form-error'), /alergias/);
      assert.equal(log.filter(l => l.body.action === 'submit').length, 0);
      await page.fill('#f-reason', 'Limpieza'); await page.click('label:has([name=allergies_status][value=yes])');
      await page.fill('[data-rows=allergies] [data-k=substance]', 'Penicilina'); await page.click('label:has([name=medications_status][value=no])');
      await page.check('[name=alerts][value=marcapasos]'); await page.click('label:has([name=floss][value=yes])');
      assert.equal(await overflow(page), 0, 'desborde en formulario ' + label); await shot(page, label + '-4-formulario');
      const draft = await page.evaluate(() => sessionStorage.getItem('smyl-intake-form-iv-1')); // borrador solo en sessionStorage
      await page.waitForTimeout(600);
      assert.ok(await page.evaluate(() => sessionStorage.getItem('smyl-intake-form-iv-1')), 'borrador en sessionStorage');
      assert.equal(await page.evaluate(() => localStorage.length), 0, 'nada en localStorage');
      assert.ok(!(await page.evaluate(() => JSON.stringify(sessionStorage))).includes('tok-ok'), 'el token no se guarda');
      await page.click('#form-send'); await page.waitForSelector('#v-thanks:not([hidden])');
      assert.equal(st.submitted.allergies[0].substance, 'Penicilina'); assert.deepEqual(st.submitted.alerts, ['marcapasos']); assert.equal(st.submitted.medications_status, 'no');
      assert.deepEqual(Object.keys(st.submitted).sort(), ['alerts','alerts_other','alerts_status','allergies','allergies_status','anesthesia_detail','anesthesia_problems','brushing','conditions','conditions_status','emergency_name','emergency_phone','floss','habits','habits_none','last_visit','medications','medications_status','notes','pain','pain_level','pain_since','pain_trigger','reason','surgeries','surgeries_status'].sort());
      assert.equal(await overflow(page), 0); await shot(page, label + '-5-gracias');
      assert.deepEqual(log.map(l => l.body.action), ['pair', 'contact', 'consent', 'submit']);
      for (const l of log) assert.ok(!('authorization' in l.headers), 'sin JWT en la página pública');
      if (errs.length) problems.push(label + ' flujo feliz: ' + errs.join(' | '));
      await page.close();

      // --- reentrada: contacto y consentimiento ya hechos
      page = await ctx.newPage(); const log2 = []; await publicServer(page, log2);
      await page.goto(base + '/entrevista-inicial.html#t=tok-resume'); await page.waitForSelector('#v-form:not([hidden])');
      assert.deepEqual(log2.map(l => l.body.action), ['pair']);
      await page.close();

      // --- errores: enlace inválido (genérico), servidor caído, sin red, sin token
      page = await ctx.newPage(); const e1 = []; page.on('console', m => { if (m.type() === 'error' && !/404|503|Failed to load resource|ERR_/.test(m.text())) e1.push(m.text()); }); page.on('pageerror', e => e1.push(String(e)));
      await publicServer(page, []);
      await page.goto(base + '/entrevista-inicial.html#t=tok-malo'); await page.waitForSelector('#v-error:not([hidden])');
      const msg = await page.textContent('#error-msg'); assert.match(msg, /no es válido o ya no está disponible/); assert.ok(!msg.includes('detalle interno'));
      assert.equal(await overflow(page), 0); await shot(page, label + '-error-enlace'); await page.close();
      page = await ctx.newPage(); await publicServer(page, [], {down: true});
      await page.goto(base + '/entrevista-inicial.html#t=tok-ok'); await page.waitForSelector('#v-error:not([hidden])');
      assert.match(await page.textContent('#error-msg'), /no está disponible por ahora/); assert.equal(await page.isVisible('#error-retry'), true); await shot(page, label + '-error-servidor'); await page.close();
      page = await ctx.newPage(); await page.route(FN, r => r.abort('failed'));
      await page.goto(base + '/entrevista-inicial.html#t=tok-ok'); await page.waitForSelector('#v-error:not([hidden])');
      assert.match(await page.textContent('#error-msg'), /No hay conexión/); await page.close();
      page = await ctx.newPage(); await page.goto(base + '/entrevista-inicial.html'); await page.waitForSelector('#v-error:not([hidden])');
      assert.match(await page.textContent('#error-msg'), /enlace o el código QR/); await page.close();
      if (e1.length) problems.push(label + ' errores: ' + e1.join(' | '));

      // --- panel de la clínica
      page = await ctx.newPage(); const pe = []; page.on('console', m => { if (m.type() === 'error') pe.push(m.text()); }); page.on('pageerror', e => pe.push(String(e)));
      const calls = []; const items = [
        {id: 'i1', branch_id: 'b1', branch_name: 'Centro', status: 'sent', created_at: '2026-12-04T10:00:00Z', expires_at: '2026-12-11T10:00:00Z', submitted_at: null, contact_name: null},
        {id: 'i2', branch_id: 'b2', branch_name: 'Norte', status: 'submitted', created_at: '2026-12-01T10:00:00Z', expires_at: '2026-12-08T10:00:00Z', submitted_at: '2026-12-02T12:00:00Z', contact_name: 'Luis Ejemplo'},
        {id: 'i3', branch_id: 'b1', branch_name: 'Centro', status: 'revoked', created_at: '2026-11-20T10:00:00Z', expires_at: '2026-11-27T10:00:00Z', submitted_at: null, contact_name: null}];
      await page.route('https://fake-project.supabase.test/functions/v1/smyl-intake-interview', async route => {
        const b = route.request().postDataJSON(); calls.push({b, auth: route.request().headers().authorization});
        if (b.action === 'list') return json(route, 200, {ok: true, items});
        if (b.action === 'create') return json(route, 200, {ok: true, id: 'i9', link: 'https://app.example.test/entrevista-inicial.html#t=' + 'a'.repeat(43), expires_at: '2026-12-11T18:00:00Z', branch_id: b.branch_id});
        if (b.action === 'revoke') { items.find(i => i.id === b.id).status = 'revoked'; return json(route, 200, {ok: true}); }
        return json(route, 400, {ok: false, error: 'x'});
      });
      await page.addInitScript(() => { Object.defineProperty(navigator, 'clipboard', {value: {writeText: t => { window.__copied = t; return Promise.resolve(); }}}); });
      await page.goto(base + '/tests/fixtures/smyl-intake-panel-preview.html'); await page.click('#open'); await page.waitForSelector('.ii-item');
      assert.equal(await page.locator('.ii-item').count(), 3);
      assert.deepEqual(await page.locator('.ii-chip').allTextContents(), ['Enviado', 'Respondida', 'Revocada']);
      assert.equal(await page.locator('.ii-revoke').count(), 1, 'solo el no consumido se revoca');
      assert.equal(calls[0].auth, 'Bearer fixture-jwt');
      assert.ok(!(await page.content()).includes('#t='), 'la lista no trae enlaces');
      await shot(page, label + '-panel-lista');
      await page.click('[data-ii-create]'); assert.match(await page.textContent('.ii-error'), /Elige la sucursal/);
      await page.selectOption('#ii-branch', 'b2'); await page.click('[data-ii-create]'); await page.waitForSelector('.ii-created');
      assert.equal(calls.find(c => c.b.action === 'create').b.branch_id, 'b2');
      assert.equal(await page.locator('.ii-qr svg').count(), 1); assert.match(await page.textContent('.ii-dialog'), /solo sirve para una persona/);
      await page.click('.ii-created .btn-primary'); assert.equal(await page.evaluate(() => window.__copied), 'https://app.example.test/entrevista-inicial.html#t=' + 'a'.repeat(43));
      assert.equal(await overflow(page), 0, 'desborde en panel ' + label); await shot(page, label + '-panel-generar');
      page.once('dialog', d => d.accept()); await page.click('.ii-revoke'); await page.waitForFunction(() => document.querySelectorAll('.ii-revoke').length === 0);
      assert.ok(calls.some(c => c.b.action === 'revoke' && c.b.id === 'i1'));
      await page.keyboard.press('Escape'); await page.click('#open'); await page.waitForSelector('.ii-item');
      assert.equal(await page.locator('.ii-created').count(), 0, 'el enlace no reaparece al reabrir');
      if (pe.length) problems.push(label + ' panel: ' + pe.join(' | '));
      await page.close();
      // una sola sucursal: directo, sin selector
      page = await ctx.newPage(); const calls1 = [];
      await page.route('https://fake-project.supabase.test/functions/v1/smyl-intake-interview', route => { const b = route.request().postDataJSON(); calls1.push(b); return json(route, 200, b.action === 'list' ? {ok: true, items: []} : {ok: true, id: 'z', link: 'https://app.example.test/e#t=x', expires_at: '2026-12-11T18:00:00Z', branch_id: b.branch_id}); });
      await page.goto(base + '/tests/fixtures/smyl-intake-panel-preview.html?branches=1'); await page.click('#open'); await page.waitForSelector('[data-ii-create]');
      assert.equal(await page.locator('#ii-branch').count(), 0); await page.click('[data-ii-create]'); await page.waitForSelector('.ii-created');
      assert.equal(calls1.find(b => b.action === 'create').branch_id, 'b1'); await page.close();
      // sin permiso: «Sin acceso»
      page = await ctx.newPage(); await page.route('https://fake-project.supabase.test/functions/v1/smyl-intake-interview', route => json(route, 403, {ok: false, error: 'Sin permiso'}));
      await page.goto(base + '/tests/fixtures/smyl-intake-panel-preview.html'); await page.click('#open'); await page.waitForSelector('.ii-empty');
      assert.match(await page.textContent('.ii-body'), /Sin acceso/); await shot(page, label + '-panel-sin-acceso'); await page.close();
      await ctx.close();
    }
  } finally { await browser.close(); srv.close(); }
  if (problems.length) { console.error('Errores de consola:\n' + problems.join('\n')); process.exit(1); }
  console.log('OK: flujo feliz pair→contact→consent→submit, reentrada, errores y panel en 1280 y 390 px sin desborde ni errores de consola.');
})().catch(e => { console.error(e); process.exit(1); });
