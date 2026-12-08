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

// Resumen que el servidor devuelve tras la conversación (sin citas ni alertas); contiene texto con HTML para comprobar textContent.
const REVIEW_SECTIONS = [
  {title: 'Alergias', status: '', lines: ['Penicilina · Urticaria (moderada)', '<b>negrita</b>']},
  {title: 'Medicamentos', status: 'No lo sabe', lines: []},
  {title: 'Cirugías', status: 'No', lines: []},
];
// Servidor falso público: token 'tok-ok' válido; 'tok-resume' ya con contacto y consentimiento; otros: inválido.
function publicServer(page, log, opts = {}) {
  const st = {contact: null, consent: null, submitted: null};
  return page.route(FN, async route => {
    const req = route.request(); log.push({url: req.url(), method: req.method(), headers: req.headers(), body: req.postDataJSON()});
    const b = req.postDataJSON();
    if (opts.down) return json(route, 503, {ok: false, error: 'Servicio no disponible'});
    if (b.action === 'pair') {
      if (b.token === 'tok-ok' || b.token === 'tok-resume' || b.token === 'tok-review' || b.token === 'tok-voz') {
        const resume = b.token !== 'tok-ok' && b.token !== 'tok-voz';
        return json(route, 200, {ok: true, id: 'iv-1', device: 'dev-1', clinic_name: 'Clínica Demo', branch_name: 'Centro', status: 'sent', expires_at: '2026-12-11T18:00:00Z', notice_version: 'smyl-integral-2026-11-v3',
          contact: resume ? {nombre: 'Ana', apellido: 'Prueba', telefono: '5512345678', email: '', fecha_nacimiento: '1990-05-01', genero: 'femenino'} : null, consent: resume || b.token === 'tok-voz', ...(opts.voice ? {voice: opts.voice} : {}), ...(b.token === 'tok-review' ? {review: {sections: REVIEW_SECTIONS}} : {})});
      }
      return json(route, 404, {ok: false, error: 'detalle interno que no debe verse'});
    }
    if (b.id !== 'iv-1' || b.device !== 'dev-1') return json(route, 403, {ok: false, error: 'No autorizado'});
    if (b.action === 'contact') {
      if (opts.contactStatus) return json(route, opts.contactStatus, {ok: false, error: opts.contactStatus === 404 ? 'detalle interno' : 'No pudimos validar sus datos. Revíselos e intente de nuevo.'});
      if (!b.contact || !b.contact.nombre || (!b.contact.telefono && !b.contact.email)) return json(route, 422, {ok: false, error: 'Falta el nombre y un teléfono o correo.'});
      st.contact = b.contact; return json(route, 200, {ok: true});
    }
    if (b.action === 'consent') {
      if (!/^[0-9a-f]{64}$/.test(b.notice_sha256 || '') || !b.notice_version) return json(route, 422, {ok: false, error: 'Consentimiento incompleto.'});
      st.consent = b; return json(route, 200, {ok: true});
    }
    if (b.action === 'submit') { st.submitted = b.answers; return json(route, 200, {ok: true}); }
    if (b.action === 'voice_consent') { st.voiceConsent = true; return json(route, 200, {ok: true}); }
    if (b.action === 'realtime') {
      if (opts.realtimeStatus) return json(route, opts.realtimeStatus, opts.realtimeError ? {ok: false, error: opts.realtimeError} : {ok: false});
      if (!/^v=0/.test(b.sdp || '')) return json(route, 400, {ok: false, error: 'SDP inválido'});
      return json(route, 200, {ok: true, answer_sdp: 'v=0\r\ns=fake\r\n', started_at: '2026-12-04T18:00:00Z', remaining_seconds: 300, turn_control: 'client', voice: opts.rtVoice || 'openai'});
    }
    if (b.action === 'realtime_turn' || b.action === 'realtime_alert') return json(route, 200, {ok: true});
    if (b.action === 'realtime_suspend') return json(route, 200, {ok: true, suspended: true});
    if (b.action === 'realtime_finish') {
      if (opts.finishStatus === 502) return json(route, 502, {ok: false, fallback: 'form'});
      if (opts.finishStatus) return json(route, opts.finishStatus, {ok: false, error: 'x'});
      if (b.review === true && !opts.oldServer) return json(route, 200, {ok: true, review: {sections: REVIEW_SECTIONS}, seconds: 42});
      return json(route, 200, {ok: true, submitted: true, seconds: 42});
    }
    if (b.action === 'realtime_confirm') {
      if (opts.confirmStatus === 'network') return route.abort('failed');
      if (opts.confirmStatus) return json(route, opts.confirmStatus, {ok: false, error: 'No hay respuestas por enviar.'});
      st.confirmed = b; return json(route, 200, {ok: true, submitted: true});
    }
    if (b.action === 'tts_screen') {
      // «Escuchar» con la voz de MILA: por defecto la voz no está configurada (la página cae a la voz local); 'ok' devuelve un audio de relleno.
      if (opts.ttsScreen === 'ok') return route.fulfill({status: 200, contentType: 'audio/mpeg', body: Buffer.alloc(400)});
      return json(route, opts.ttsScreen === 409 ? 409 : 503, {ok: false, error: 'La voz de MILA no está disponible.', code: opts.ttsScreen === 409 ? 'tts_not_active' : 'tts_not_configured'});
    }
    return json(route, 400, {ok: false, error: 'Acción desconocida'});
  }).then(() => st);
}

async function overflow(page) { return page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth); }
async function shot(page, name) { if (shots) await page.screenshot({path: path.join(shots, name + '.png'), fullPage: true}); }

(async () => {
  const srv = await serve(); const base = 'http://127.0.0.1:' + srv.address().port;
  const browser = await chromium.launch({args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream']});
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
      assert.deepEqual(await page.locator('#welcome-list li').allTextContents(), ['Leer el aviso de privacidad', 'Dejar sus datos de contacto', 'Contestar unas preguntas de salud']);
      assert.match(await page.textContent('#welcome-steps'), /unos 5 minutos.*no es una cita ni crea una cuenta/); assert.equal((await page.textContent('#welcome-go')).trim(), 'Empezar'); assert.equal(await page.isVisible('#stepper'), false, 'sin indicador en la bienvenida');
      await page.click('#welcome-go'); await page.waitForSelector('#v-notice:not([hidden])');
      assert.equal(await page.textContent('#steps'), 'Paso 1 de 3 · Aviso de privacidad'); assert.equal(await page.evaluate(() => document.getElementById('stepfill').style.width), '33%');
      assert.equal(await page.evaluate(() => document.getElementById('notice-details').open), false, 'el aviso completo empieza cerrado'); assert.equal(await page.isVisible('#notice-box'), false);
      assert.match(await page.textContent('#notice-brief'), /En pocas palabras[\s\S]*Sus respuestas son para el equipo de su clínica\.[\s\S]*Se usan para preparar su atención dental\.[\s\S]*Puede dejar de contestar cuando quiera\./);
      assert.equal(await page.isVisible('#notice-brief'), true); assert.equal((await page.textContent('#notice-go')).trim(), 'Sí, estoy de acuerdo');
      await page.click('#notice-details summary'); assert.equal(await page.isVisible('#notice-box'), true, '«Leer el aviso completo» lo abre'); await page.click('#notice-details summary');
      assert.equal(await page.isDisabled('#notice-go'), true);
      assert.match(await page.locator('#notice-box').textContent(), /Clínica Demo/);
      assert.equal(await overflow(page), 0, 'desborde en aviso ' + label); await shot(page, label + '-3-aviso');
      await page.check('#notice-check'); await page.click('#notice-go'); await page.waitForSelector('#v-contact:not([hidden])');
      assert.equal(await page.textContent('#steps'), 'Paso 2 de 3 · Sus datos');
      assert.equal(st.consent.notice_version, 'smyl-integral-2026-11-v3');
      const expected = await page.evaluate(() => { const t = window.SmylPrivacyNotice.render('Clínica Demo', {}).text; return crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)).then(b => Array.from(new Uint8Array(b)).map(x => x.toString(16).padStart(2, '0')).join('')); });
      assert.equal(st.consent.notice_sha256, expected, 'huella SHA-256 del texto mostrado');
      // datos completos (escrito): validación mínima
      assert.equal(await page.isVisible('#c-dia'), true); assert.equal(await page.isVisible('#contact-voice-note'), false);
      assert.equal(await page.getAttribute('#c-nombre', 'placeholder'), 'Ej. María'); assert.equal(await page.getAttribute('#c-telefono', 'placeholder'), 'Ej. 55 1234 5678');
      assert.ok(await page.evaluate(() => parseFloat(getComputedStyle(document.getElementById('c-nombre')).fontSize) >= 18 && document.getElementById('c-nombre').offsetHeight >= 56), 'campos grandes');
      // permiso opcional de seguimiento: casilla grande, desmarcada por defecto, con su aclaración
      assert.equal(await page.isVisible('#c-followup'), true); assert.equal(await page.isChecked('#c-followup'), false, 'desmarcada por defecto');
      assert.equal(await page.textContent('label[for=c-followup]'), 'Si no termino la entrevista, la clínica puede llamarme o escribirme por WhatsApp para ayudarme.');
      assert.equal(await page.textContent('#c-followup-note'), 'Es opcional. Si no la marca, la clínica no verá su nombre ni su teléfono hasta que envíe la entrevista, salvo que mencione una urgencia.');
      assert.ok(await page.evaluate(() => document.getElementById('c-followup').offsetWidth >= 24 && parseFloat(getComputedStyle(document.querySelector('label[for=c-followup]')).fontSize) >= 15), 'casilla grande');
      assert.equal(await overflow(page), 0, 'desborde con la casilla ' + label);
      await page.click('#contact-go'); assert.equal(await page.textContent('#c-nombre-err'), 'Escriba su nombre.');
      assert.equal(log.filter(l => l.body.action === 'contact').length, 0);
      await page.fill('#c-nombre', 'Ana'); await page.fill('#c-apellido', 'Prueba'); await page.fill('#c-telefono', '5512345678'); await page.fill('#c-email', 'ana@example.com'); await page.selectOption('#c-anio', '1990'); await page.selectOption('#c-mes', '05'); await page.selectOption('#c-dia', '01'); await page.selectOption('#c-genero', 'femenino');
      assert.equal(await overflow(page), 0, 'desborde en datos ' + label); await shot(page, label + '-2-datos');
      await page.click('#contact-go'); await page.waitForSelector('#v-form:not([hidden])');
      assert.equal(await page.textContent('#steps'), 'Paso 3 de 3 · Preguntas de salud');
      assert.equal(await page.isVisible('#alert-opts input[value=embarazo]'), true, 'mujer adulta: se ofrece la opción de embarazo');
      assert.equal(st.contact.nombre, 'Ana'); assert.equal(st.contact.genero, 'femenino');
      assert.strictEqual(log.filter(l => l.body.action === 'contact').pop().body.followup, false, 'sin marcar: followup false');
      // formulario: error si faltan alergias y medicamentos
      await page.click('#form-send'); assert.match(await page.textContent('#form-error'), /Por favor responda al menos si tiene alergias/);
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
      assert.equal(await page.textContent('#thanks-title'), 'Listo, ya se envió'); assert.match(await page.textContent('#v-thanks'), /Ya puede cerrar esta página\./); assert.match(await page.textContent('#v-thanks'), /marque al 911/); assert.equal(await page.isVisible('#stepper'), false);
      assert.equal(st.submitted.allergies[0].substance, 'Penicilina'); assert.deepEqual(st.submitted.alerts, ['marcapasos']); assert.equal(st.submitted.medications_status, 'no');
      assert.deepEqual(Object.keys(st.submitted).sort(), ['alerts','alerts_other','alerts_status','allergies','allergies_status','anesthesia_detail','anesthesia_problems','brushing','conditions','conditions_status','emergency_name','emergency_phone','floss','habits','habits_none','last_visit','medications','medications_status','notes','pain','pain_level','pain_since','pain_trigger','reason','surgeries','surgeries_status'].sort());
      assert.equal(await overflow(page), 0); await shot(page, label + '-5-gracias');
      assert.deepEqual(log.map(l => l.body.action), ['pair', 'consent', 'contact', 'submit']);
      for (const l of log) assert.ok(!('authorization' in l.headers), 'sin JWT en la página pública');
      if (errs.length) problems.push(label + ' flujo feliz: ' + errs.join(' | '));
      await page.close();

      // --- reentrada: contacto y consentimiento ya hechos
      page = await ctx.newPage(); const log2 = []; await publicServer(page, log2);
      await page.goto(base + '/entrevista-inicial.html#t=tok-resume'); await page.waitForSelector('#v-form:not([hidden])');
      assert.deepEqual(log2.map(l => l.body.action), ['pair']);
      await page.close();

      // --- voz con MILA (servidor y WebRTC simulados; micrófono falso de Chromium; no hay voz real)
      const FAKE_RTC = () => {
        window.__sent = [];
        window.RTCPeerConnection = class {
          constructor() { this.iceGatheringState = 'complete'; this.localDescription = null; }
          addTrack() {} addEventListener() {} removeEventListener() {}
          createDataChannel() { window.__dc = {readyState: 'open', send: m => window.__sent.push(JSON.parse(m)), close() { window.__dcClosed = true; }}; return window.__dc; }
          async createOffer() { return {type: 'offer', sdp: 'v=0\r\ns=fake-offer\r\n'}; }
          async setLocalDescription(o) { this.localDescription = o; }
          async setRemoteDescription(a) { window.__answer = a; }
          close() { window.__pcClosed = true; }
        };
        window.__ev = ev => window.__dc.onmessage({data: JSON.stringify(ev)});
      };
      // Micrófono y AudioContext simulados: nivel alto salvo window.__MICLEVEL='silent'; window.__MIC='deny' niega el permiso.
      const FAKE_AUDIO = () => {
        window.__ac = {opened: 0, closed: 0}; window.__gum = {calls: 0, stopped: 0};
        window.AudioContext = class {
          constructor() { window.__ac.opened++; } resume() {}
          createMediaStreamSource() { return {connect() {}}; }
          createAnalyser() { return {fftSize: 1024, getByteTimeDomainData(a) { const loud = window.__MICLEVEL !== 'silent'; for (let i = 0; i < a.length; i++) a[i] = loud ? (i % 2 ? 200 : 56) : 128; }}; }
          close() { window.__ac.closed++; }
        };
        const md = navigator.mediaDevices, orig = md.getUserMedia.bind(md);
        md.getUserMedia = async c => {
          window.__gum.calls++;
          if (window.__MIC === 'deny') { const e = new Error('denied'); e.name = 'NotAllowedError'; throw e; }
          const s = await orig(c); s.getTracks().forEach(t => { const stop = t.stop.bind(t); t.stop = () => { window.__gum.stopped++; stop(); }; }); return s;
        };
      };
      // «Escuchar»: voz del navegador simulada (window.__VOICES) y registro de lo que se pronuncia.
      const FAKE_SPEECH = () => {
        window.__spoken = []; window.__cancels = 0;
        window.SpeechSynthesisUtterance = class { constructor(t) { this.text = t; } };
        Object.defineProperty(window, 'speechSynthesis', {configurable: true, value: {getVoices: () => window.__VOICES || [], addEventListener() {}, cancel() { window.__cancels++; }, speak(u) { window.__spoken.push(u.text); window.__lastUtt = u; if (window.__autoEnd) setTimeout(() => { u.onstart && u.onstart(); u.onend && u.onend(); }, 5); }}});
      };
      const passMic = async pg => {
        await pg.waitForSelector('#v-mictest:not([hidden])'); await pg.click('#mic-start');
        await pg.waitForFunction(() => !document.getElementById('mic-go').disabled); await pg.click('#mic-go');
      };
      const VOICE = {available: true, screen_tts: true, consent: false, used_seconds: 0, active: false, limit_seconds: 600};
      // sin voz: bienvenida → aviso → datos (completos) → formulario
      const toNotice = async (pg, token) => {
        await pg.goto(base + '/entrevista-inicial.html#t=' + (token || 'tok-ok')); await pg.waitForSelector('#v-welcome:not([hidden])'); await pg.click('#welcome-go');
        await pg.waitForSelector('#v-notice:not([hidden])'); await pg.check('#notice-check'); await pg.click('#notice-go');
        await pg.waitForSelector('#v-contact:not([hidden])'); await pg.fill('#c-nombre', 'Ana'); await pg.fill('#c-telefono', '5512345678'); await pg.click('#contact-go');
      };
      // con voz: bienvenida → elegir → aviso → (hablar) aviso de voz, SIN pantalla «Sus datos»; (escribir) datos completos
      const toVoice = async (pg, pick, opts) => {
        await pg.goto(base + '/entrevista-inicial.html#t=tok-ok'); await pg.waitForSelector('#v-welcome:not([hidden])'); await pg.click('#welcome-go');
        await pg.waitForSelector('#v-choose:not([hidden])');
        if (opts && opts.shoot) { assert.equal(await pg.textContent('#steps'), 'Paso 1 de 4 · Cómo contestar'); assert.equal(await pg.evaluate(() => document.getElementById('stepfill').style.width), '25%'); assert.equal(await overflow(pg), 0, 'desborde en elegir ' + label); await shot(pg, label + '-voz-1-elegir'); }
        const byVoice = (pick || '#choose-voice') === '#choose-voice';
        await pg.click(pick || '#choose-voice');
        await pg.waitForSelector('#v-notice:not([hidden])'); assert.equal(await pg.textContent('#steps'), byVoice ? 'Paso 2 de 3 · Aviso de privacidad' : 'Paso 2 de 4 · Aviso de privacidad');
        await pg.check('#notice-check'); await pg.click('#notice-go');
        if (byVoice) { await pg.waitForSelector('#v-vconsent:not([hidden])'); assert.equal(await pg.isVisible('#v-contact'), false, 'hablando con MILA no hay pantalla «Sus datos»'); return; }
        await pg.waitForSelector('#v-contact:not([hidden])');
        assert.equal(await pg.isVisible('#c-dia'), true, 'fecha de nacimiento visible'); assert.equal(await pg.isVisible('#c-genero'), true, 'sexo visible'); assert.equal(await pg.textContent('label[for=c-genero]'), 'Sexo (opcional)'); assert.equal(await pg.textContent('#c-genero-note'), 'Nos ayuda a no hacerle preguntas que no le aplican.'); assert.deepEqual(await pg.$$eval('#c-genero option', o => o.map(x => x.value + '=' + x.textContent)), ['=Elija una opción', 'femenino=Mujer', 'masculino=Hombre']); assert.equal(await pg.isVisible('#contact-voice-note'), false);
        assert.equal(await pg.isVisible('#c-apellido'), true); assert.equal(await pg.textContent('#steps'), 'Paso 3 de 4 · Sus datos');
        await pg.fill('#c-nombre', 'Ana'); await pg.fill('#c-apellido', 'Prueba'); await pg.fill('#c-telefono', '5512345678');
        if (opts && opts.genero) await pg.selectOption('#c-genero', opts.genero); if (opts && opts.fecha) { await pg.selectOption('#c-anio', opts.fecha.slice(0, 4)); await pg.selectOption('#c-mes', opts.fecha.slice(5, 7)); await pg.selectOption('#c-dia', opts.fecha.slice(8, 10)); }
        await pg.click('#contact-go');
      };
      // MILA entiende los datos: llama a datos_contacto; la persona los revisa y toca «Son correctos» (cierra la tarjeta y guarda con la acción contact)
      const callData = (pg, args, id) => pg.evaluate(([a, i]) => window.__ev({type: 'response.output_item.done', item: {type: 'function_call', name: 'datos_contacto', arguments: JSON.stringify(a), call_id: i}}), [args, id || 'dc-' + Math.random()]);
      const confirmData = async (pg, args) => {
        await callData(pg, args || {nombre: 'Ana', apellido: 'Prueba', telefono: '5512345678'});
        await pg.waitForSelector('#v-contact.sheet:not([hidden])'); await pg.click('#contact-go');
        await pg.waitForFunction(() => document.getElementById('v-contact').hidden);
      };
      const voicePage = async (opts, rtc = true) => {
        const pg = await ctx.newPage(); const ve = [];
        pg.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|50\d|40\d/.test(m.text())) ve.push(m.text()); }); pg.on('pageerror', e => ve.push(String(e)));
        if (rtc) await pg.addInitScript(FAKE_RTC); else await pg.addInitScript(() => { delete window.RTCPeerConnection; });
        await pg.addInitScript(FAKE_AUDIO);
        const vlog = []; const vst = await publicServer(pg, vlog, opts);
        return {pg, ve, vlog, vst};
      };
      {
        // voz no disponible (o navegador sin WebRTC): solo formulario, sin mensaje de error
        let {pg, ve, vlog} = await voicePage({voice: {available: false, consent: false}});
        await toNotice(pg); await pg.waitForSelector('#v-form:not([hidden])'); assert.equal(await pg.isVisible('#v-choose'), false); assert.equal(await pg.isVisible('#form-voice-note'), false); await pg.close();
        ({pg, ve} = await voicePage({voice: VOICE}, false));
        await toNotice(pg); await pg.waitForSelector('#v-form:not([hidden])'); assert.equal(await pg.isVisible('#v-choose'), false, 'sin WebRTC no se ofrece voz'); await pg.close();
        ({pg, ve} = await voicePage({}));
        await toNotice(pg); await pg.waitForSelector('#v-form:not([hidden])', {timeout: 5000}); await pg.close();

        // interrupción con la voz de ElevenLabs (módulo de voz simulado): baja el volumen al hablar encima, corta si sigue hablando,
        // MILA recibe qué alcanzó a oír la persona y lo que faltó, y la transcripción guarda solo lo escuchado. Un «ajá» no la corta.
        {
          const iv = await voicePage({voice: VOICE, rtVoice: 'elevenlabs'});
          await iv.pg.route('**/smyl-mila-rt-voice.js*', route => route.fulfill({status: 200, contentType: 'application/javascript', body:
            "window.SmylMilaRtVoice={create:function(){var w=window.__rv={busy:false,ducks:[],cancels:0,resets:0,said:'',current:''};return {push:function(){w.busy=true;},flush:function(){},cancel:function(){w.cancels++;w.busy=false;},unlock:function(){},idle:function(){return !w.busy;},speaking:function(){return w.busy;},destroy:function(){w.busy=false;},heard:function(){return {said:w.said,current:w.current};},resetHeard:function(){w.resets++;w.said='';w.current='';},duck:function(on){w.ducks.push(on);}};},cortar:function(){return {frases:[],resto:''};}};"}));
          const p = iv.pg;
          await toVoice(p, '#choose-voice'); await p.waitForSelector('#v-vconsent:not([hidden])'); await p.click('#vconsent-go'); await p.waitForSelector('#v-mictest:not([hidden])');
          await p.click('#mic-start'); await p.waitForFunction(() => document.getElementById('mic-say').textContent === '¡Le escuchamos bien!');
          await p.click('#mic-go'); await p.waitForFunction(() => !document.getElementById('live-end').disabled);
          await p.evaluate(() => window.__ev({type: 'session.created', session: {instructions: 'Eres MILA'}}));
          const FULL = 'Gracias. Ahora le pregunto: ¿toma algún medicamento todos los días? ¿Y tiene alguna alergia?';
          await p.evaluate(full => { window.__ev({type: 'response.created', response: {id: 'r2'}}); window.__ev({type: 'response.output_text.delta', response_id: 'r2', delta: full}); window.__rv.said = 'Gracias.'; window.__rv.current = 'Ahora le pregunto: ¿toma algún medicamento todos los días?'; window.__sent.length = 0; }, FULL);
          assert.equal(await p.evaluate(() => window.__rv.resets), 1, 'cada respuesta nueva reinicia lo escuchado');
          // Un «ajá» corto mientras habla: baja y sube el volumen, no se corta ni se contesta.
          await p.evaluate(() => { window.__ev({type: 'input_audio_buffer.speech_started'}); window.__ev({type: 'input_audio_buffer.speech_stopped'}); window.__ev({type: 'conversation.item.input_audio_transcription.completed', transcript: 'Ajá.'}); });
          await p.waitForTimeout(1300);
          assert.deepEqual(await p.evaluate(() => window.__rv.ducks), [true, false]); assert.equal(await p.evaluate(() => window.__rv.cancels), 0); assert.deepEqual(await p.evaluate(() => window.__sent.map(m => m.type)), []);
          // Habla encima y sigue hablando: a los ~1 s MILA se calla aunque aún no haya transcripción.
          await p.evaluate(() => window.__ev({type: 'input_audio_buffer.speech_started'}));
          assert.equal(await p.evaluate(() => window.__rv.cancels), 0, 'no se corta al instante');
          await p.waitForFunction(() => window.__rv.cancels === 1, null, {timeout: 3000});
          assert.deepEqual(await p.evaluate(() => window.__sent.map(m => m.type)), ['response.cancel', 'output_audio_buffer.clear']);
          await p.evaluate(() => { window.__ev({type: 'response.done', response: {id: 'r2', status: 'cancelled'}}); window.__ev({type: 'input_audio_buffer.speech_stopped'}); window.__ev({type: 'conversation.item.input_audio_transcription.completed', transcript: 'Perdón, no le entendí bien'}); });
          await p.waitForFunction(() => window.__sent.some(m => m.type === 'response.create'));
          const sent = await p.evaluate(() => window.__sent);
          const note = sent.find(m => m.type === 'conversation.item.create' && m.item && m.item.role === 'system');
          assert.ok(note, 'MILA recibe la nota de la interrupción antes de contestar');
          assert.deepEqual(sent.map(m => m.type).slice(-2), ['conversation.item.create', 'response.create']);
          const nt = note.item.content[0].text;
          assert.match(nt, /alcanzó a escuchar: «Gracias\.»/); assert.match(nt, /Se cortó mientras decías: «Ahora le pregunto: ¿toma algún medicamento todos los días\?»/);
          assert.match(nt, /No llegó a escuchar: «¿Y tiene alguna alergia\?»/); assert.match(nt, /Primero responde a lo que te acaba de decir\. Después, si lo que no escuchó sigue siendo necesario/);
          for (let i = 0; i < 30 && !iv.vlog.some(l => l.body.action === 'realtime_turn' && /interrumpió/.test(l.body.text || '')); i++) await p.waitForTimeout(100);
          const turns = iv.vlog.filter(l => l.body.action === 'realtime_turn' && l.body.role === 'mila').map(l => l.body.text);
          assert.ok(turns.includes('Gracias. Ahora le pregunto: ¿toma algún medicamento todos los días? … (la persona la interrumpió)'), 'la transcripción guarda solo lo que oyó: ' + JSON.stringify(turns));
          assert.ok(!turns.some(t => /alergia/.test(t)), 'lo que no se dijo no entra a la transcripción');
          if (iv.ve.length) problems.push(label + ' interrupción: ' + iv.ve.join(' | '));
          await p.close();
        }
        // flujo completo: elegir → consentimiento de voz separado → conversación → gracias
        ({pg, ve, vlog} = await voicePage({voice: VOICE}));
        await toVoice(pg, '#choose-voice', {shoot: true}); await pg.waitForSelector('#v-vconsent:not([hidden])');
        assert.deepEqual(vlog.map(l => l.body.action), ['pair', 'consent'], 'por voz el aviso va antes de cualquier acción de voz y los datos se piden después, a MILA');
        assert.match(await pg.textContent('#v-vconsent'), /Su voz se procesa con inteligencia artificial de proveedores externos.*su nombre completo, su teléfono celular, su fecha de nacimiento y su sexo \(si los dice\).*No se guarda el audio\./);
        assert.equal(vlog.filter(l => l.body.action === 'voice_consent').length, 0, 'la voz no arranca sin aceptar'); assert.equal(await pg.textContent('#steps'), 'Paso 3 de 3 · Sus datos y preguntas de salud'); assert.equal(await pg.evaluate(() => document.getElementById('stepfill').style.width), '100%');
        assert.equal(await overflow(pg), 0, 'desborde en consentimiento de voz ' + label); await shot(pg, label + '-voz-2-consentimiento');
        await pg.click('#vconsent-go'); await pg.waitForSelector('#v-mictest:not([hidden])');
        assert.equal(vlog.filter(l => l.body.action === 'realtime').length, 0, 'la prueba de micrófono va antes de la conversación'); assert.equal(await pg.evaluate(() => window.__gum.calls), 0, 'no se pide el micrófono hasta tocar «Probar el micrófono»');
        assert.equal(await pg.textContent('#steps'), 'Paso 3 de 3 · Sus datos y preguntas de salud');
        assert.match(await pg.textContent('#v-mictest'), /su celular le mostrará un aviso parecido al de esta imagen\. En ese aviso, toque «Permitir»\./);
        assert.match(await pg.textContent('.fp-sample .fp-tag'), /Ejemplo · solo es una imagen/); assert.equal(await pg.evaluate(() => getComputedStyle(document.querySelector('.fp-sample')).pointerEvents), 'none', 'el ejemplo no se puede tocar');
        assert.match(await pg.textContent('.fakeprompt'), /Bloquear.*Permitir/); assert.equal(await pg.isVisible('#mic-write'), true); assert.equal(await pg.isVisible('#mic-go'), false);
        assert.equal(await overflow(pg), 0, 'desborde en prueba de micrófono ' + label); await shot(pg, label + '-voz-2b-microfono');
        await pg.click('#mic-start'); await pg.waitForFunction(() => document.getElementById('mic-say').textContent === '¡Le escuchamos bien!');
        assert.equal(await pg.isDisabled('#mic-go'), false); assert.equal((await pg.textContent('#mic-go')).trim(), 'Empezar la entrevista');
        assert.equal(await overflow(pg), 0, 'desborde en micrófono listo ' + label); await shot(pg, label + '-voz-2c-microfono-ok');
        await pg.click('#mic-go'); await pg.waitForSelector('#v-live:not([hidden])'); await pg.waitForFunction(() => !document.getElementById('live-end').disabled);
        assert.ok(await pg.evaluate(() => window.__ac.closed >= 1 && window.__gum.stopped >= 1), 'la prueba apaga las pistas y cierra el AudioContext');
        assert.deepEqual(vlog.map(l => l.body.action).slice(-2), ['voice_consent', 'realtime']);
        assert.equal(await pg.textContent('#live-state'), 'Ahora hable usted'); assert.equal(await pg.textContent('#live-stageline'), 'Etapa 1 de 2');
        assert.ok(await pg.evaluate(() => parseFloat(getComputedStyle(document.getElementById('live-state')).fontSize) >= 20), 'letrero de turno grande');
        assert.equal(await pg.locator('#v-live .listen').count(), 0, 'sin «Escuchar» en la conversación');
        assert.match(vlog[vlog.length - 1].body.sdp, /^v=0/); assert.equal((await pg.evaluate(() => window.__answer)).type, 'answer');
        assert.match(await pg.textContent('#live-timer'), /Tiempo disponible: [45]:\d\d/);
        assert.equal(await overflow(pg), 0, 'desborde en conversación ' + label);
        await pg.evaluate(() => window.__ev({type: 'session.created', session: {instructions: 'Eres MILA'}}));
        await pg.waitForFunction(() => window.__sent.some(m => m.type === 'conversation.item.create'));
        await pg.evaluate(() => window.__ev({type: 'output_audio_buffer.started'})); assert.equal(await pg.textContent('#live-state'), 'MILA está hablando…');
        await pg.evaluate(() => window.__ev({type: 'input_audio_buffer.speech_started'})); assert.equal(await pg.textContent('#live-state'), 'Le escucho…');
        await pg.evaluate(() => window.__ev({type: 'input_audio_buffer.speech_stopped'})); assert.equal(await pg.textContent('#live-state'), 'MILA está pensando…');
        await pg.evaluate(() => window.__ev({type: 'response.created', response: {id: 'r1'}}));
        await pg.evaluate(() => window.__ev({type: 'response.output_audio_transcript.done', transcript: 'Hola Ana, soy MILA. ¿Tienes alergias?'}));
        assert.match(await pg.textContent('#live-text'), /soy MILA/); assert.equal(await pg.textContent('#live-who'), 'MILA');
        await pg.evaluate(() => window.__ev({type: 'conversation.item.input_audio_transcription.completed', transcript: 'Soy alérgica a la penicilina'}));
        await pg.evaluate(() => window.__ev({type: 'response.output_item.done', item: {type: 'function_call', name: 'registrar_alerta', arguments: JSON.stringify({tipo: 'alergia', detalle: 'penicilina'}), call_id: 'c1'}}));
        await pg.waitForFunction(() => window.__sent.some(m => m.item && m.item.type === 'function_call_output'));
        assert.equal(await pg.isVisible('#live-sos'), false, 'una alergia no muestra el botón del 911');
        await pg.evaluate(() => window.__ev({type: 'response.output_item.done', item: {type: 'function_call', name: 'registrar_alerta', arguments: JSON.stringify({tipo: 'urgencia', detalle: 'dolor en el pecho'}), call_id: 'c2'}}));
        await pg.waitForSelector('#live-sos:not([hidden])');
        assert.equal(await pg.getAttribute('#sos-call', 'href'), 'tel:911');
        assert.equal(await overflow(pg), 0, 'desborde con el aviso del 911 ' + label);
        await shot(pg, label + '-voz-911');
        await pg.click('#sos-close'); assert.equal(await pg.isVisible('#live-sos'), false);
        await pg.evaluate(() => window.__ev({type: 'response.done', response: {status: 'completed', usage: {input_tokens: 10, output_tokens: 5}}}));
        await shot(pg, label + '-voz-3-conversacion');
        await confirmData(pg, {nombre: 'Ana', apellido: 'Prueba', telefono: '5512345678'});
        await pg.click('#live-pause'); assert.equal(await pg.getAttribute('#live-pause', 'aria-pressed'), 'true'); await pg.click('#live-pause');
        await pg.click('#live-end'); await pg.waitForSelector('#v-review:not([hidden])');
        assert.equal(await pg.isVisible('#v-thanks'), false, 'todavía no se envía: primero se revisa');
        assert.equal(vlog.filter(l => l.body.action === 'realtime_confirm').length, 0);
        assert.equal(await pg.textContent('#review-title'), 'Ya terminamos'); assert.match(await pg.textContent('#v-review'), /Revise que esté bien y toque «Enviar a la clínica»\./); assert.equal(await pg.textContent('#steps'), 'Paso 3 de 3 · Sus datos y preguntas de salud');
        const rvText = await pg.textContent('#review-list');
        assert.match(rvText, /Alergias/); assert.match(rvText, /Penicilina · Urticaria \(moderada\)/); assert.match(rvText, /No lo sabe/); assert.match(rvText, /<b>negrita<\/b>/, 'el texto del servidor va como texto, no como HTML');
        assert.equal(await pg.locator('#review-list b').count(), 0);
        assert.equal(await pg.getAttribute('#review-note', 'maxlength'), '1000');
        assert.equal(await overflow(pg), 0, 'desborde en revisión ' + label); await shot(pg, label + '-voz-3b-revision');
        await pg.fill('#review-note', 'También soy alérgica al látex');
        await pg.click('#review-send'); await pg.waitForSelector('#v-thanks:not([hidden])');
        const acts = vlog.map(l => l.body); const turns = acts.filter(b => b.action === 'realtime_turn');
        assert.deepEqual(turns.map(t => t.role), ['mila', 'paciente']); assert.match(turns[1].text, /penicilina/);
        assert.deepEqual(acts.filter(b => b.action === 'realtime_alert').map(b => [b.tipo, b.detalle]), [['alergia', 'penicilina'], ['urgencia', 'dolor en el pecho']]);
        const fin = acts.filter(b => b.action === 'realtime_finish'); assert.equal(fin.length, 1); assert.equal(fin[0].usage.input_tokens, 10); assert.strictEqual(fin[0].review, true, 'pide el resumen antes de enviar');
        const conf = acts.filter(b => b.action === 'realtime_confirm'); assert.equal(conf.length, 1); assert.deepEqual([conf[0].id, conf[0].device, conf[0].correction], ['iv-1', 'dev-1', 'También soy alérgica al látex']);
        assert.equal(acts.filter(b => b.action === 'submit').length, 0, 'por voz no se envía el formulario');
        assert.ok(await pg.evaluate(() => window.__dcClosed && window.__pcClosed), 'se cierra la conexión');
        assert.equal(await overflow(pg), 0, 'desborde en gracias por voz ' + label); await shot(pg, label + '-voz-4-gracias');
        assert.equal(await pg.evaluate(() => localStorage.length), 0); assert.ok(!(await pg.evaluate(() => JSON.stringify(sessionStorage))).includes('tok-ok'));
        if (ve.length) problems.push(label + ' voz: ' + ve.join(' | '));
        await pg.close();

        // dos etapas: fin_etapa_1 muestra «Seguir» / «Enviar así»; tocar «Enviar así» manda el nudge, oculta y el cierre lleva stage2:'skipped'
        const toLive = async (pg, vlog, noData) => {
          await toVoice(pg); await pg.waitForSelector('#v-vconsent:not([hidden])'); await pg.click('#vconsent-go'); await passMic(pg); await pg.waitForSelector('#v-live:not([hidden])');
          await pg.waitForFunction(() => !document.getElementById('live-end').disabled);
          await pg.evaluate(() => window.__ev({type: 'session.created', session: {instructions: 'Eres MILA'}}));
          if (!noData) await confirmData(pg);
        };
        const nudges = pg => pg.evaluate(() => window.__sent.filter(m => m.item && m.item.role === 'system').map(m => m.item.content[0].text));
        ({pg, ve, vlog} = await voicePage({voice: VOICE}));
        await toLive(pg, vlog);
        assert.equal(await pg.isVisible('#live-stage-choice'), false, 'los botones de etapa están ocultos al inicio');
        await pg.evaluate(() => window.__ev({type: 'response.output_item.done', item: {type: 'function_call', name: 'fin_etapa_1', arguments: '{}', call_id: 'e1'}}));
        await pg.waitForSelector('#live-stage-choice:not([hidden])');
        assert.equal((await pg.textContent('#stage-go')).trim(), 'Seguir (2 min)'); assert.equal((await pg.textContent('#stage-send')).trim(), 'Enviar así');
        assert.ok(await pg.evaluate(() => window.__sent.some(m => m.item && m.item.type === 'function_call_output' && m.item.call_id === 'e1' && JSON.parse(m.item.output).ok === true)), 'responde el function_call_output');
        assert.equal(await overflow(pg), 0, 'desborde con botones de etapa ' + label);
        const box = await pg.locator('#live-stage-choice').boundingBox(); const ctl = await pg.locator('.live-controls').boundingBox(); const vw = (await pg.viewportSize()).width;
        assert.ok(box.x >= 0 && box.x + box.width <= vw, 'botones dentro de la pantalla ' + label);
        assert.ok(box.y + box.height <= ctl.y + 1, 'botones encima de los controles ' + label);
        await shot(pg, label + '-voz-etapas');
        await pg.click('#stage-send');
        assert.equal(await pg.isVisible('#live-stage-choice'), false);
        assert.deepEqual((await nudges(pg)).filter(t => /tocó/.test(t)), ['La persona tocó «Enviar así»: haz el resumen breve de lo contestado, confirma, despídete y llama a entrevista_completa.']);
        await pg.click('#live-end'); await pg.waitForSelector('#v-review:not([hidden])');
        assert.equal(vlog.filter(l => l.body.action === 'realtime_finish')[0].body.stage2, 'skipped');
        assert.equal(await pg.textContent('#review-pending'), 'Las preguntas de la segunda parte quedaron pendientes. Las podrá completar en su consulta.');
        assert.equal(await pg.isVisible('#review-pending'), true); assert.equal(await overflow(pg), 0, 'desborde en revisión con pendientes ' + label);
        if (ve.length) problems.push(label + ' etapas-enviar: ' + ve.join(' | '));
        await pg.close();

        // «Seguir» por voz (decision_etapa_2): se ocultan sin nudge y el cierre NO lleva stage2
        ({pg, ve, vlog} = await voicePage({voice: VOICE}));
        await toLive(pg, vlog);
        await pg.evaluate(() => window.__ev({type: 'response.output_item.done', item: {type: 'function_call', name: 'fin_etapa_1', arguments: '{}', call_id: 'e1'}}));
        await pg.waitForSelector('#live-stage-choice:not([hidden])');
        await pg.evaluate(() => window.__ev({type: 'response.output_item.done', item: {type: 'function_call', name: 'decision_etapa_2', arguments: JSON.stringify({decision: 'seguir'}), call_id: 'e2'}}));
        await pg.waitForSelector('#live-stage-choice', {state: 'hidden'});
        assert.equal(await pg.textContent('#live-stageline'), 'Etapa 2 de 2');
        assert.equal((await nudges(pg)).filter(t => /tocó/.test(t)).length, 0, 'por voz no hay nudge');
        await pg.click('#live-end'); await pg.waitForSelector('#v-review:not([hidden])');
        assert.equal(vlog.filter(l => l.body.action === 'realtime_finish')[0].body.stage2, undefined);
        assert.equal(await pg.isVisible('#review-pending'), false);
        if (ve.length) problems.push(label + ' etapas-seguir: ' + ve.join(' | '));
        await pg.close();

        // elegir escribir al inicio: datos completos y formulario, sin ninguna acción de voz
        ({pg, ve, vlog} = await voicePage({voice: VOICE}));
        await toVoice(pg, '#choose-write'); await pg.waitForSelector('#v-form:not([hidden])');
        assert.match(await pg.textContent('#steps'), /Paso 4 de 4 · Preguntas de salud/);
        assert.equal(vlog.filter(l => /^(voice_consent|realtime)/.test(l.body.action)).length, 0); await pg.close();

        // formulario escrito: la opción de embarazo se oculta con Hombre, con menor de 10 años o mayor de 60; sin datos se muestra
        for (const [opts2, visible] of [[{genero: 'masculino'}, false], [{genero: 'femenino', fecha: '2021-01-01'}, false], [{genero: 'femenino', fecha: '1950-01-01'}, false], [{genero: 'femenino', fecha: '1990-01-01'}, true], [{genero: 'femenino'}, true], [{}, true]]) {
          ({pg, ve, vlog} = await voicePage({voice: VOICE}));
          await toVoice(pg, '#choose-write', opts2); await pg.waitForSelector('#v-form:not([hidden])');
          assert.equal(await pg.isVisible('#alert-opts input[value=embarazo]'), visible, 'embarazo ' + JSON.stringify(opts2));
          assert.equal(await pg.isVisible('#alert-opts input[value=anticoagulante]'), true); await pg.close();
        }

        // «Escuchar»: solo con una voz LOCAL en español; lee título y párrafos de la tarjeta (en el aviso, nunca el texto completo); show() cancela
        const LOCAL = [{localService: false, lang: 'es-MX', name: 'En red'}, {localService: true, lang: 'en-US', name: 'Inglés'}, {localService: true, lang: 'es_MX', name: 'Local'}];
        const spokenNow = pg => pg.evaluate(() => window.__spoken.slice());
        ({pg, ve, vlog} = await voicePage({voice: VOICE}));
        await pg.addInitScript(FAKE_SPEECH); await pg.addInitScript(v => { window.__VOICES = v; }, LOCAL);
        await pg.goto(base + '/entrevista-inicial.html#t=tok-ok'); await pg.waitForSelector('#v-welcome:not([hidden])');
        assert.deepEqual(await pg.locator('#welcome-list li').allTextContents().then(a => a.length), 4, 'con voz son 4 pasos en la bienvenida');
        assert.equal(await pg.isVisible('#v-welcome .listen'), true); assert.equal((await pg.textContent('#v-welcome .listen')).trim(), 'Escuchar'); assert.equal(await pg.locator('#v-welcome .listen svg').count(), 1);
        // voz de MILA no disponible en el servidor (503): cae a la voz LOCAL; al terminar la lectura el botón vuelve solo a «Escuchar»
        await pg.evaluate(() => { window.__autoEnd = true; });
        await pg.click('#v-welcome .listen');
        await pg.waitForFunction(() => /Toma unos 5 minutos/.test(window.__spoken.join(' ')));
        let sp = (await spokenNow(pg)).join(' '); assert.match(sp, /Le damos la bienvenida/, 'lee el título'); assert.match(sp, /Leer el aviso de privacidad/, 'lee la lista de pasos');
        await pg.waitForFunction(() => document.querySelector('#v-welcome .listen .lbl').textContent.trim() === 'Escuchar');
        const t1 = vlog.filter(l => l.body.action === 'tts_screen'); assert.ok(t1.length >= 1, 'pide la voz de MILA al servidor');
        assert.ok(t1.every(l => l.body.screen === 'v-welcome' && l.body.id === 'iv-1' && l.body.device === 'dev-1' && typeof l.body.text === 'string' && l.body.text.length > 0));
        assert.ok(t1.every(l => !/^(Ana|5512345678)$/.test(l.body.text)), 'solo texto de la página');
        await pg.evaluate(() => { window.__autoEnd = false; window.__spoken.length = 0; });
        await pg.click('#v-welcome .listen'); await pg.waitForFunction(() => window.__spoken.length > 0);
        assert.equal(await pg.evaluate(() => [window.__lastUtt.voice.name, window.__lastUtt.voice.localService, window.__lastUtt.lang].join('|')), 'Local|true|es_MX', 'el respaldo usa solo la voz local');
        assert.equal((await pg.textContent('#v-welcome .listen')).trim(), 'Detener'); assert.equal(await pg.getAttribute('#v-welcome .listen', 'aria-pressed'), 'true');
        await pg.click('#v-welcome .listen'); assert.equal((await pg.textContent('#v-welcome .listen')).trim(), 'Escuchar'); assert.ok(await pg.evaluate(() => window.__cancels) >= 1, 'Detener cancela');
        const c0 = await pg.evaluate(() => window.__cancels);
        await pg.click('#v-welcome .listen'); await pg.click('#welcome-go'); await pg.waitForSelector('#v-choose:not([hidden])');
        assert.ok(await pg.evaluate(() => window.__cancels) > c0, 'cambiar de pantalla cancela la lectura'); assert.equal((await pg.textContent('#v-welcome .listen')).trim(), 'Escuchar');
        assert.equal(await pg.isVisible('#v-choose .listen'), true);
        await pg.click('#choose-write'); await pg.waitForSelector('#v-notice:not([hidden])');
        await pg.evaluate(() => { window.__autoEnd = true; window.__spoken.length = 0; }); await pg.click('#v-notice .listen');
        await pg.waitForFunction(() => /Leí el aviso de privacidad y doy mi consentimiento/.test(window.__spoken.join(' '))); sp = (await spokenNow(pg)).join(' ');
        assert.match(sp, /En pocas palabras/); assert.match(sp, /Sus respuestas son para el equipo de su clínica\./);
        const firstNotice = await pg.evaluate(() => document.querySelector('#notice-box p').textContent.trim());
        assert.ok(firstNotice.length > 20 && !sp.includes(firstNotice.slice(0, 40)), 'no lee el aviso completo');
        assert.ok(vlog.filter(l => l.body.action === 'tts_screen' && l.body.screen === 'v-notice').length >= 1);
        await pg.waitForFunction(() => document.querySelector('#v-notice .listen .lbl').textContent.trim() === 'Escuchar');
        await pg.check('#notice-check'); await pg.click('#notice-go'); await pg.waitForSelector('#v-contact:not([hidden])');
        await pg.evaluate(() => { window.__spoken.length = 0; }); await pg.click('#v-contact .listen'); await pg.waitForFunction(() => /Sus datos/.test(window.__spoken.join(' ')));
        assert.equal(await pg.isVisible('#v-contact .listen'), true); assert.equal(await overflow(pg), 0, 'desborde con «Escuchar» ' + label); await shot(pg, label + '-escuchar');
        await pg.fill('#c-nombre', 'Ana'); await pg.fill('#c-telefono', '5512345678'); await pg.click('#contact-go'); await pg.waitForSelector('#v-form:not([hidden])');
        assert.equal(await pg.locator('#v-form .listen').count(), 0, 'sin «Escuchar» en el formulario');
        assert.equal(vlog.filter(l => l.body.action === 'tts_screen' && !['v-welcome', 'v-notice', 'v-contact'].includes(l.body.screen)).length, 0); await pg.close();
        // la voz de MILA responde: se pide con la pantalla correcta y, si el audio no sirve, cae a la voz local sin quedarse muda
        ({pg, ve, vlog} = await voicePage({voice: VOICE, ttsScreen: 'ok'}));
        await pg.addInitScript(FAKE_SPEECH); await pg.addInitScript(v => { window.__VOICES = v; }, LOCAL); await pg.addInitScript(() => { window.__autoEnd = true; });
        await pg.goto(base + '/entrevista-inicial.html#t=tok-ok'); await pg.waitForSelector('#v-welcome:not([hidden])');
        await pg.click('#v-welcome .listen');
        await pg.waitForFunction(() => document.querySelector('#v-welcome .listen .lbl').textContent.trim() === 'Escuchar');
        await pg.waitForTimeout(100); assert.ok(vlog.some(l => l.body.action === 'tts_screen' && l.body.screen === 'v-welcome')); await pg.close();
        // sin voces locales en español (solo en red, o ninguna): con voz de MILA disponible el botón aparece y, sin voz local, la lectura termina en silencio
        for (const voices of [[{localService: false, lang: 'es-MX', name: 'En red'}, {localService: true, lang: 'en-US', name: 'x'}], []]) {
          ({pg, ve, vlog} = await voicePage({voice: VOICE}));
          await pg.addInitScript(FAKE_SPEECH); await pg.addInitScript(v => { window.__VOICES = v; }, voices);
          await pg.goto(base + '/entrevista-inicial.html#t=tok-ok'); await pg.waitForSelector('#v-welcome:not([hidden])');
          assert.equal(await pg.isVisible('#v-welcome .listen'), true, 'con voz de MILA el botón se ve aunque no haya voz local');
          await pg.click('#v-welcome .listen');
          await pg.waitForFunction(() => document.querySelector('#v-welcome .listen .lbl').textContent.trim() === 'Escuchar');
          assert.deepEqual(await spokenNow(pg), [], 'nunca habla con una voz en red'); assert.ok(vlog.some(l => l.body.action === 'tts_screen')); await pg.close();
          // sin voz de MILA (no disponible) y sin voz local en español: el botón no aparece
          ({pg, ve} = await voicePage({voice: Object.assign({}, VOICE, {available: false})}));
          await pg.addInitScript(FAKE_SPEECH); await pg.addInitScript(v => { window.__VOICES = v; }, voices);
          await pg.goto(base + '/entrevista-inicial.html#t=tok-ok'); await pg.waitForSelector('#v-welcome:not([hidden])');
          assert.equal(await pg.isVisible('#v-welcome .listen'), false, 'sin ninguna voz se oculta'); await pg.close();
        }
        ({pg, ve} = await voicePage({voice: Object.assign({}, VOICE, {available: false})}));
        await pg.addInitScript(() => { Object.defineProperty(window, 'speechSynthesis', {configurable: true, value: undefined}); delete window.SpeechSynthesisUtterance; });
        await pg.goto(base + '/entrevista-inicial.html#t=tok-ok'); await pg.waitForSelector('#v-welcome:not([hidden])');
        assert.equal(await pg.isVisible('#v-welcome .listen'), false, 'sin speechSynthesis ni voz de MILA se oculta'); await pg.close();
        // las voces llegan tarde (voiceschanged): el botón aparece cuando ya hay una voz local
        ({pg, ve} = await voicePage({voice: Object.assign({}, VOICE, {available: false})}));
        await pg.addInitScript(FAKE_SPEECH); await pg.addInitScript(() => { window.__VOICES = []; const h = []; window.speechSynthesis.addEventListener = (t, f) => { if (t === 'voiceschanged') h.push(f); }; window.__late = () => { window.__VOICES = [{localService: true, lang: 'es-US', name: 'Tarde'}]; h.forEach(f => f()); }; });
        await pg.goto(base + '/entrevista-inicial.html#t=tok-ok'); await pg.waitForSelector('#v-welcome:not([hidden])');
        assert.equal(await pg.isVisible('#v-welcome .listen'), false); await pg.evaluate(() => window.__late()); assert.equal(await pg.isVisible('#v-welcome .listen'), true); await pg.close();
        // resumen final: lee título, instrucciones y secciones, no la nota ni el aviso
        // SIN consentimiento de voz en esta entrevista: la revisión (lo que MILA entendió) NO se manda al servidor; se lee con la voz local
        ({pg, ve, vlog} = await voicePage({voice: VOICE}));
        await pg.addInitScript(FAKE_SPEECH); await pg.addInitScript(v => { window.__VOICES = v; }, LOCAL);
        await pg.goto(base + '/entrevista-inicial.html#t=tok-review'); await pg.waitForSelector('#v-review:not([hidden])');
        await pg.click('#v-review .listen'); sp = await spokenNow(pg);
        assert.equal(vlog.filter(l => l.body.action === 'tts_screen').length, 0, 'v-review sin consentimiento de voz no llama al servidor');
        assert.ok(sp.includes('Ya terminamos')); assert.ok(sp.includes('Alergias')); assert.ok(sp.includes('Penicilina · Urticaria (moderada)')); assert.ok(sp.includes('No lo sabe')); assert.ok(!sp.some(t => /Algo que corregir/.test(t)));
        assert.equal(await overflow(pg), 0, 'desborde en revisión con «Escuchar» ' + label); await pg.close();
        // CON consentimiento de voz: la revisión sí se pide con la voz de MILA
        ({pg, ve, vlog} = await voicePage({voice: Object.assign({}, VOICE, {consent: true})}));
        await pg.addInitScript(FAKE_SPEECH); await pg.addInitScript(v => { window.__VOICES = v; }, LOCAL);
        await pg.goto(base + '/entrevista-inicial.html#t=tok-review'); await pg.waitForSelector('#v-review:not([hidden])');
        await pg.click('#v-review .listen'); await pg.waitForFunction(() => window.__spoken.length > 0);
        assert.ok(vlog.some(l => l.body.action === 'tts_screen' && l.body.screen === 'v-review'), 'con consentimiento pide la voz de MILA'); await pg.close();
        // celular horizontal: la conversación cabe sin desborde y el letrero de turno queda dentro de la pantalla
        if (label === '390') {
          ({pg, ve} = await voicePage({voice: Object.assign({}, VOICE, {consent: true})}));
          await toVoice(pg); await pg.waitForSelector('#v-vconsent:not([hidden])'); await pg.click('#vconsent-go'); await passMic(pg); await pg.waitForFunction(() => !document.getElementById('live-end').disabled);
          await pg.setViewportSize({width: 844, height: 390}); await pg.waitForTimeout(300);
          assert.equal(await overflow(pg), 0, 'desborde en horizontal');
          const bb = await pg.locator('#live-state').boundingBox(); assert.ok(bb.y >= 0 && bb.y + bb.height <= 390, 'letrero de turno visible en horizontal');
          const cb = await pg.locator('.live-controls').boundingBox(); assert.ok(cb.y + cb.height <= 390 + 1, 'controles visibles en horizontal'); await shot(pg, label + '-voz-3c-horizontal'); await pg.close();
        }

        // consentimiento de voz ya dado: no se pide otra vez (un toque para empezar, por el audio de iOS)
        ({pg, ve, vlog} = await voicePage({voice: Object.assign({}, VOICE, {consent: true})}));
        await toVoice(pg); await pg.waitForSelector('#v-vconsent:not([hidden])'); assert.equal(await pg.textContent('#vconsent-go'), 'Hablar con MILA');
        await pg.click('#vconsent-go'); await passMic(pg); await pg.waitForSelector('#v-live:not([hidden])');
        await pg.waitForFunction(() => !document.getElementById('live-end').disabled);
        assert.equal(vlog.filter(l => l.body.action === 'voice_consent').length, 0); await pg.close();
        // ya con aviso y datos (vuelve a abrir el enlace): elegir voz arranca directo
        ({pg, ve, vlog} = await voicePage({voice: Object.assign({}, VOICE, {consent: true})}));
        await pg.goto(base + '/entrevista-inicial.html#t=tok-resume'); await pg.waitForSelector('#v-choose:not([hidden])'); await pg.click('#choose-voice'); await passMic(pg);
        await pg.waitForSelector('#v-live:not([hidden])'); await pg.waitForFunction(() => !document.getElementById('live-end').disabled);
        assert.equal(vlog.filter(l => l.body.action === 'voice_consent').length, 0); await pg.close();

        // sin tiempo / límite / interruptor (409, 429, 503): se ofrece el formulario escrito; si el servidor dijo por qué, se muestra esa razón
        const WHY = {429: 'Hay demasiados intentos de conversación desde esta conexión. Intente de nuevo en un rato o use el formulario.', 409: 'Ya hay una conversación con MILA abierta en este enlace.'};
        for (const code of [503, 429, 409]) {
          ({pg, ve} = await voicePage({voice: Object.assign({}, VOICE, {consent: true}), realtimeStatus: code, realtimeError: WHY[code]}));
          await toVoice(pg); await pg.waitForSelector('#v-vconsent:not([hidden])'); await pg.click('#vconsent-go'); await passMic(pg); await pg.waitForSelector('#choose-error:not([hidden])');
          const m = await pg.textContent('#choose-error');
          if (code === 503) assert.match(m, /no está disponible por ahora.*formulario escrito/, 'sin razón del servidor: mensaje general');
          else if (code === 429) assert.equal(m, WHY[429], 'la razón ya menciona el formulario: no se repite');
          else assert.equal(m, WHY[409] + ' Puede contestar el formulario escrito.');
          assert.equal(await pg.isVisible('#choose-voice'), false, 'sin botón de voz tras ' + code);
          if (code === 503) { assert.equal(await overflow(pg), 0, 'desborde en aviso de voz no disponible ' + label); await shot(pg, label + '-voz-503'); }
          await pg.click('#choose-write'); await pg.waitForSelector('#v-contact:not([hidden])'); assert.equal(await pg.textContent('#contact-title'), 'Sus datos', 'sin voz, los datos se escriben');
          await pg.fill('#c-nombre', 'Ana'); await pg.fill('#c-telefono', '5512345678'); await pg.click('#contact-go'); await pg.waitForSelector('#v-form:not([hidden])');
          if (ve.length) problems.push(label + ' voz ' + code + ': ' + ve.join(' | '));
          await pg.close();
        }
        // micrófono rechazado en la prueba: se explica cómo activarlo, se puede reintentar o escribir; al salir todo queda apagado
        ({pg, ve} = await voicePage({voice: Object.assign({}, VOICE, {consent: true})}));
        await pg.addInitScript(() => { window.__MIC = 'deny'; });
        await toVoice(pg); await pg.waitForSelector('#v-vconsent:not([hidden])'); await pg.click('#vconsent-go'); await pg.waitForSelector('#v-mictest:not([hidden])'); await pg.click('#mic-start');
        await pg.waitForSelector('#mic-denied:not([hidden])');
        assert.match(await pg.textContent('#mic-denied'), /Toque el candado junto a la dirección de la página y permita el micrófono\./);
        assert.equal(await pg.isVisible('#mic-retry'), true); assert.equal(await pg.isVisible('#mic-write'), true); assert.equal(await pg.isVisible('#mic-go'), false);
        assert.equal((await pg.textContent('#mic-retry')).trim(), 'Intentar de nuevo'); assert.equal((await pg.textContent('#mic-write')).trim(), 'Prefiero escribir');
        assert.equal(await overflow(pg), 0, 'desborde con permiso negado ' + label); await shot(pg, label + '-voz-2d-microfono-negado');
        // «Intentar de nuevo» tras permitirlo
        await pg.evaluate(() => { window.__MIC = 'ok'; }); await pg.click('#mic-retry'); await pg.waitForFunction(() => !document.getElementById('mic-go').disabled);
        await pg.click('#mic-write'); await pg.waitForSelector('#v-contact:not([hidden])');
        assert.ok(await pg.evaluate(() => window.__ac.closed >= 1 && window.__gum.stopped >= 1), 'salir de la prueba apaga el micrófono y el AudioContext');
        assert.equal(await pg.textContent('#steps'), 'Paso 3 de 4 · Sus datos', 'al elegir escribir se piden los datos escritos');
        await pg.fill('#c-nombre', 'Ana'); await pg.fill('#c-telefono', '5512345678'); await pg.click('#contact-go'); await pg.waitForSelector('#v-form:not([hidden])');
        assert.equal(await pg.textContent('#steps'), 'Paso 4 de 4 · Preguntas de salud');
        await pg.close();
        // el permiso se concede en la prueba pero falla al abrir la conversación: se vuelve a elegir y la voz sigue disponible
        ({pg, ve} = await voicePage({voice: Object.assign({}, VOICE, {consent: true})}));
        await toVoice(pg); await pg.waitForSelector('#v-vconsent:not([hidden])'); await pg.click('#vconsent-go'); await pg.waitForSelector('#v-mictest:not([hidden])'); await pg.click('#mic-start');
        await pg.waitForFunction(() => !document.getElementById('mic-go').disabled); await pg.evaluate(() => { window.__MIC = 'deny'; }); await pg.click('#mic-go'); await pg.waitForSelector('#choose-error:not([hidden])');
        assert.match(await pg.textContent('#choose-error'), /permiso para usar el micrófono/); assert.equal(await pg.isVisible('#choose-voice'), true); await pg.close();

        // sin oírse: «No me escucha» aparece a los ~8 s con consejos y «Empezar de todos modos»
        if (label === '390') {
          ({pg, ve} = await voicePage({voice: Object.assign({}, VOICE, {consent: true})}));
          await pg.addInitScript(() => { window.__MICLEVEL = 'silent'; });
          await toVoice(pg); await pg.waitForSelector('#v-vconsent:not([hidden])'); await pg.click('#vconsent-go'); await pg.waitForSelector('#v-mictest:not([hidden])'); await pg.click('#mic-start');
          await pg.waitForSelector('#mic-go'); assert.equal(await pg.isDisabled('#mic-go'), true); assert.equal(await pg.isVisible('#mic-nohear'), false, 'todavía no');
          await pg.waitForSelector('#mic-nohear:not([hidden])', {timeout: 12000});
          await pg.click('#mic-nohear'); assert.match(await pg.textContent('#mic-tips'), /Suba el volumen.*acerque el celular/);
          assert.equal(await pg.isDisabled('#mic-go'), true, 'no se habilita sin oírse'); assert.equal(await pg.isVisible('#mic-anyway'), true); assert.equal(await overflow(pg), 0, 'desborde con consejos del micrófono');
          await pg.click('#mic-anyway'); await pg.waitForSelector('#v-live:not([hidden])'); await pg.waitForFunction(() => !document.getElementById('live-end').disabled);
          assert.equal(await pg.isVisible('#v-mictest'), false); await pg.close();
        }

        // servidor viejo (responde sin resumen): se muestra «gracias» como antes
        ({pg, ve} = await voicePage({voice: Object.assign({}, VOICE, {consent: true}), oldServer: true}));
        await toVoice(pg); await pg.waitForSelector('#v-vconsent:not([hidden])'); await pg.click('#vconsent-go'); await passMic(pg); await pg.waitForFunction(() => !document.getElementById('live-end').disabled); await confirmData(pg); await pg.click('#live-end');
        await pg.waitForSelector('#v-thanks:not([hidden])'); await pg.close();
        // revisión: sin internet al enviar → error en línea, botón de nuevo disponible y no se pierde la nota; sin doble envío
        ({pg, ve, vlog} = await voicePage({voice: Object.assign({}, VOICE, {consent: true}), confirmStatus: 'network'}));
        await toVoice(pg); await pg.waitForSelector('#v-vconsent:not([hidden])'); await pg.click('#vconsent-go'); await passMic(pg); await pg.waitForFunction(() => !document.getElementById('live-end').disabled); await confirmData(pg); await pg.click('#live-end');
        await pg.waitForSelector('#v-review:not([hidden])'); await pg.fill('#review-note', 'nota'); await pg.click('#review-send');
        await pg.waitForSelector('#review-error:not([hidden])'); assert.match(await pg.textContent('#review-error'), /conexión/);
        assert.equal(await pg.isDisabled('#review-send'), false); assert.equal(await pg.inputValue('#review-note'), 'nota'); assert.equal(await pg.isVisible('#v-thanks'), false); await pg.close();
        // revisión: 409 (ya no hay resumen) → formulario escrito con aviso; 404 → enlace no disponible
        ({pg, ve} = await voicePage({voice: Object.assign({}, VOICE, {consent: true}), confirmStatus: 409}));
        await toVoice(pg); await pg.waitForSelector('#v-vconsent:not([hidden])'); await pg.click('#vconsent-go'); await passMic(pg); await pg.waitForFunction(() => !document.getElementById('live-end').disabled); await confirmData(pg); await pg.click('#live-end');
        await pg.waitForSelector('#v-review:not([hidden])'); await pg.click('#review-send'); await pg.waitForSelector('#v-form:not([hidden])');
        assert.match(await pg.textContent('#form-voice-note'), /Conteste el formulario escrito/); await pg.close();
        ({pg, ve} = await voicePage({voice: Object.assign({}, VOICE, {consent: true}), confirmStatus: 404}));
        await toVoice(pg); await pg.waitForSelector('#v-vconsent:not([hidden])'); await pg.click('#vconsent-go'); await passMic(pg); await pg.waitForFunction(() => !document.getElementById('live-end').disabled); await confirmData(pg); await pg.click('#live-end');
        await pg.waitForSelector('#v-review:not([hidden])'); await pg.click('#review-send'); await pg.waitForSelector('#v-error:not([hidden])'); await pg.close();
        // cerró la página antes de enviar: al abrir el enlace otra vez, el pair trae el resumen y se muestra directo
        ({pg, ve, vlog} = await voicePage({voice: Object.assign({}, VOICE, {consent: true})}));
        await pg.goto(base + '/entrevista-inicial.html#t=tok-review'); await pg.waitForSelector('#v-review:not([hidden])');
        assert.match(await pg.textContent('#review-list'), /Penicilina/); assert.equal(await pg.isVisible('#v-choose'), false);
        await pg.click('#review-send'); await pg.waitForSelector('#v-thanks:not([hidden])'); assert.equal(vlog.filter(l => l.body.action === 'realtime_confirm').length, 1);
        if (ve.length) problems.push(label + ' revisión: ' + ve.join(' | '));
        await pg.close();

        // finish 502 con fallback: se abre el formulario con el mensaje; 404: enlace consumido
        ({pg, ve, vlog} = await voicePage({voice: Object.assign({}, VOICE, {consent: true}), finishStatus: 502}));
        await toVoice(pg); await pg.waitForSelector('#v-vconsent:not([hidden])'); await pg.click('#vconsent-go'); await passMic(pg); await pg.waitForFunction(() => !document.getElementById('live-end').disabled); await confirmData(pg); await pg.click('#live-end');
        await pg.waitForSelector('#v-form:not([hidden])'); assert.match(await pg.textContent('#form-voice-note'), /No pudimos procesar la conversación\. Conteste el formulario escrito\./);
        assert.equal(await overflow(pg), 0, 'desborde en formulario tras fallback ' + label); await shot(pg, label + '-voz-502');
        await pg.fill('#f-reason', 'Limpieza'); await pg.click('label:has([name=allergies_status][value=no])'); await pg.click('label:has([name=medications_status][value=no])'); await pg.click('#form-send'); await pg.waitForSelector('#v-thanks:not([hidden])');
        if (ve.length) problems.push(label + ' voz 502: ' + ve.join(' | '));
        await pg.close();
        ({pg, ve} = await voicePage({voice: Object.assign({}, VOICE, {consent: true}), finishStatus: 404}));
        await toVoice(pg); await pg.waitForSelector('#v-vconsent:not([hidden])'); await pg.click('#vconsent-go'); await passMic(pg); await pg.waitForFunction(() => !document.getElementById('live-end').disabled); await confirmData(pg); await pg.click('#live-end');
        await pg.waitForSelector('#v-error:not([hidden])'); assert.match(await pg.textContent('#error-msg'), /no es válido o ya no está disponible/); await pg.close();

        // cerrar la pestaña a media conversación: un solo realtime_suspend con keepalive (no se envía; se puede continuar al volver)
        ({pg, ve, vlog} = await voicePage({voice: Object.assign({}, VOICE, {consent: true})}));
        await toVoice(pg); await pg.waitForSelector('#v-vconsent:not([hidden])'); await pg.click('#vconsent-go'); await passMic(pg); await pg.waitForFunction(() => !document.getElementById('live-end').disabled);
        await pg.evaluate(() => window.dispatchEvent(new Event('pagehide'))); await pg.waitForTimeout(300);
        assert.equal(vlog.filter(l => l.body.action === 'realtime_suspend').length, 1); assert.equal(vlog.filter(l => l.body.action === 'realtime_finish').length, 0);
        assert.equal(vlog.find(l => l.body.action === 'realtime_suspend').body.started_at, '2026-12-04T18:00:00Z'); await pg.close();

        // se cae la conexión a media conversación: NO se envía; pantalla para continuar, enviar lo que lleva o escribir
        for (const how of ['canal', 'offline']) {
          ({pg, ve, vlog} = await voicePage({voice: Object.assign({}, VOICE, {consent: true})}));
          await toVoice(pg); await pg.waitForSelector('#v-vconsent:not([hidden])'); await pg.click('#vconsent-go'); await passMic(pg); await pg.waitForFunction(() => !document.getElementById('live-end').disabled);
          assert.equal(vlog.find(l => l.body.action === 'realtime').body.resume, true, 'siempre pide continuar una conversación cortada'); await confirmData(pg);
          await pg.evaluate(() => window.__ev({type: 'conversation.item.input_audio_transcription.completed', transcript: 'Me duele una muela desde ayer'}));
          if (how === 'canal') await pg.evaluate(() => window.__dc.onclose());
          else { await pg.context().setOffline(true); }
          await pg.waitForSelector('#v-lost:not([hidden])', {timeout: 12000});
          if (how === 'offline') await pg.context().setOffline(false);
          assert.match(await pg.textContent('#lost-msg'), /se perdió la conexión/);
          assert.equal(vlog.filter(l => l.body.action === 'realtime_finish').length, 0, 'un corte no envía la entrevista');
          if (how === 'canal') {
            await pg.waitForTimeout(200);
            assert.equal(vlog.filter(l => l.body.action === 'realtime_suspend').length, 1);
            assert.equal(await overflow(pg), 0, 'desborde en conversación cortada ' + label); await shot(pg, label + '-voz-5-cortada');
            // continuar: otra conversación con resume
            const openedBefore = await pg.evaluate(() => window.__ac.opened);
            await pg.click('#lost-resume'); await pg.waitForSelector('#v-live:not([hidden])'); await pg.waitForFunction(() => !document.getElementById('live-end').disabled);
            assert.equal(vlog.filter(l => l.body.action === 'realtime').length, 2); assert.equal(vlog.filter(l => l.body.action === 'realtime')[1].body.resume, true);
            assert.equal(await pg.isVisible('#v-mictest'), false, 'al retomar no se muestra la prueba de micrófono'); assert.equal(await pg.evaluate(() => window.__ac.opened), openedBefore, 'al retomar no se vuelve a medir el micrófono');
            // otro corte y ahora «Terminar y enviar lo que llevo»
            await pg.evaluate(() => window.__dc.onclose()); await pg.waitForSelector('#v-lost:not([hidden])');
            await pg.click('#lost-send'); await pg.waitForSelector('#v-review:not([hidden])');
            assert.equal(vlog.filter(l => l.body.action === 'realtime_finish').length, 1);
            assert.strictEqual(vlog.find(l => l.body.action === 'realtime_finish').body.review, true);
            await pg.click('#review-send'); await pg.waitForSelector('#v-thanks:not([hidden])');
            assert.equal(vlog.find(l => l.body.action === 'realtime_confirm').body.correction, '');
          } else {
            await pg.click('#lost-write'); await pg.waitForSelector('#v-form:not([hidden])');
          }
          if (ve.length) problems.push(label + ' voz cortada ' + how + ': ' + ve.join(' | '));
          await pg.close();
        }

        // ---- DATOS POR VOZ: MILA los pide, aparecen escritos en una tarjeta, la persona los corrige y toca «Son correctos»
        {
          let ve2, vlog2;
          ({pg, ve: ve2, vlog: vlog2} = await voicePage({voice: Object.assign({}, VOICE, {consent: true})}));
          await toVoice(pg); await pg.waitForSelector('#v-vconsent:not([hidden])');
          assert.deepEqual(vlog2.map(l => l.body.action), ['pair', 'consent'], 'sin pantalla de datos: ni contact antes de la conversación');
          await pg.click('#vconsent-go'); await passMic(pg); await pg.waitForSelector('#v-live:not([hidden])'); await pg.waitForFunction(() => !document.getElementById('live-end').disabled);
          assert.equal(vlog2.filter(l => l.body.action === 'contact').length, 0, 'la conversación abre sin datos');
          assert.equal(await pg.isVisible('#v-contact'), false);
          // saludo sin nombre: la indicación puntual pide los datos
          await pg.evaluate(() => window.__ev({type: 'session.created', session: {instructions: 'Eres MILA'}}));
          assert.match((await nudges(pg)).join('|'), /saluda a la persona.*pídele su nombre y apellidos/);
          // MILA entiende los datos y llama a la herramienta: aparece la tarjeta, prellenada, con el micrófono aún abierto
          await callData(pg, {nombre: 'María José', apellido: 'López Prueba', telefono: '5598765432', fecha_nacimiento: '1990-05-01', sexo: 'femenino'}, 'dc-1');
          await pg.waitForSelector('#v-contact.sheet:not([hidden])');
          assert.equal(await pg.textContent('#contact-title'), 'Revise sus datos'); assert.equal((await pg.textContent('#contact-go')).trim(), 'Son correctos');
          assert.match(await pg.textContent('#contact-voice-note'), /MILA escribió aquí lo que usted le dijo/); assert.equal(await pg.isVisible('#contact-back'), false);
          assert.deepEqual(await pg.evaluate(() => ['c-nombre', 'c-apellido', 'c-telefono', 'c-dia', 'c-mes', 'c-anio', 'c-genero', 'c-fecha'].map(id => document.getElementById(id).value)), ['María José', 'López Prueba', '55 9876 5432', '01', '05', '1990', 'femenino', '1990-05-01']);
          assert.equal(await pg.isVisible('#v-live'), true, 'la conversación sigue detrás de la tarjeta'); assert.equal(await pg.isVisible('#v-contact .listen'), false, 'sin «Escuchar» en la tarjeta');
          assert.equal(await pg.isChecked('#c-followup'), false, 'seguimiento desmarcado por defecto'); assert.equal(await pg.isVisible('#c-followup-note'), true);
          assert.equal(await pg.evaluate(() => window.__sent.filter(m => m.item && m.item.type === 'function_call_output' && m.item.call_id === 'dc-1').length), 0, 'MILA espera: todavía no se le contesta');
          assert.equal(vlog2.filter(l => l.body.action === 'contact').length, 0, 'nada se guarda hasta tocar «Son correctos»');
          assert.equal(await overflow(pg), 0, 'desborde con la tarjeta ' + label);
          const sb = await pg.locator('#v-contact').boundingBox(), vp2 = await pg.viewportSize();
          assert.ok(sb.x >= 0 && sb.x + sb.width <= vp2.width + 0.5 && sb.y >= 0 && sb.y + sb.height <= vp2.height + 0.5, 'tarjeta dentro de la pantalla ' + label);
          await shot(pg, label + '-voz-datos');
          // validación: teléfono incompleto → error en la tarjeta y nada se guarda
          await pg.fill('#c-telefono', '123'); await pg.click('#contact-go');
          assert.match(await pg.textContent('#c-telefono-err'), /al menos 10 dígitos/); assert.equal(vlog2.filter(l => l.body.action === 'contact').length, 0);
          // MILA entiende una corrección por voz: vuelve a llamar; el teléfono cambia y lo que la persona corrigió a mano (apellidos) se conserva
          await pg.fill('#c-apellido', 'López Corregido');
          await callData(pg, {nombre: 'María José', apellido: 'López Prueba', telefono: '55 1111 2222', fecha_nacimiento: '1990-05-01', sexo: 'femenino'}, 'dc-2');
          await pg.waitForFunction(() => document.getElementById('c-telefono').value === '55 1111 2222');
          assert.equal(await pg.inputValue('#c-apellido'), 'López Corregido', 'la corrección a mano que MILA no tocó se conserva');
          assert.equal(await pg.isVisible('#c-telefono-err'), false);
          await pg.fill('#c-telefono', '5511112233'); // y la persona corrige el teléfono escribiendo
          await pg.click('#contact-go'); await pg.waitForFunction(() => document.getElementById('v-contact').hidden);
          const cb = vlog2.filter(l => l.body.action === 'contact'); assert.equal(cb.length, 1);
          assert.deepEqual(cb[0].body.contact, {nombre: 'María José', apellido: 'López Corregido', telefono: '5511112233', fecha_nacimiento: '1990-05-01', genero: 'femenino'});
          assert.strictEqual(cb[0].body.followup, false);
          const outs = await pg.evaluate(() => window.__sent.filter(m => m.item && m.item.type === 'function_call_output' && /^dc-/.test(m.item.call_id)).map(m => [m.item.call_id, JSON.parse(m.item.output)]));
          assert.deepEqual(outs.map(o => o[0]), ['dc-1', 'dc-2'], 'las dos llamadas reciben respuesta; la última lleva la confirmación');
          assert.match(outs[0][1].nota, /Reemplazada/);
          assert.match(outs[1][1].mensaje, /^Datos confirmados\. Nombre de pila: María\./);
          assert.match(outs[1][1].mensaje, /Haz la pregunta normal de la guía: «¿Está embarazada o en lactancia\?»/, 'mujer adulta: pregunta de embarazo normal');
          assert.doesNotMatch(JSON.stringify(outs), /femenino|masculino|1990|edad|5511112233/, 'a MILA solo la indicación de embarazo, ni sexo ni edad ni teléfono');
          const lastSent = await pg.evaluate(() => window.__sent.slice(-1)[0]); assert.equal(lastSent.type, 'response.create', 'MILA sigue con la entrevista');
          assert.equal(await pg.isVisible('#v-live'), true); assert.equal(await pg.isVisible('#v-contact'), false);
          // ya confirmados: otra llamada se contesta sin tarjeta
          await callData(pg, {nombre: 'X', telefono: '5500000000'}, 'dc-3'); await pg.waitForTimeout(100);
          assert.equal(await pg.isVisible('#v-contact'), false); assert.match(await pg.evaluate(() => window.__sent.filter(m => m.item && m.item.call_id === 'dc-3').map(m => m.item.output)[0]), /ya están confirmados/);
          // terminar ahora sí envía (los datos ya están confirmados)
          await pg.click('#live-end'); await pg.waitForSelector('#v-review:not([hidden])');
          assert.equal(vlog2.filter(l => l.body.action === 'realtime_finish').length, 1);
          if (ve2.length) problems.push(label + ' datos por voz: ' + ve2.join(' | '));
          await pg.close();

          // fecha inválida de MILA: queda vacía; sexo masculino: no se pregunta por embarazo; texto del servidor sin HTML
          ({pg, ve: ve2, vlog: vlog2} = await voicePage({voice: Object.assign({}, VOICE, {consent: true})}));
          await toVoice(pg); await pg.click('#vconsent-go'); await passMic(pg); await pg.waitForFunction(() => !document.getElementById('live-end').disabled);
          await callData(pg, {nombre: '<b>Luis</b>', apellido: '', telefono: '5500001111', fecha_nacimiento: '2031-02-30', sexo: 'masculino'}, 'dc-9');
          await pg.waitForSelector('#v-contact.sheet:not([hidden])');
          assert.deepEqual(await pg.evaluate(() => ['c-dia', 'c-mes', 'c-anio', 'c-fecha'].map(id => document.getElementById(id).value)), ['', '', '', ''], 'una fecha inválida se deja vacía');
          assert.equal(await pg.locator('#v-contact b').count(), 0, 'lo que dice MILA se pone como texto, no como HTML');
          await pg.click('#contact-go'); await pg.waitForFunction(() => document.getElementById('v-contact').hidden);
          const o9 = await pg.evaluate(() => JSON.parse(window.__sent.filter(m => m.item && m.item.call_id === 'dc-9')[0].item.output));
          assert.match(o9.mensaje, /No preguntes por embarazo ni lactancia/); assert.doesNotMatch(JSON.stringify(o9), /masculino/);
          assert.equal(vlog2.find(l => l.body.action === 'contact').body.contact.fecha_nacimiento, undefined);
          // casilla de seguimiento marcada en la tarjeta
          await pg.close();
          ({pg, ve: ve2, vlog: vlog2} = await voicePage({voice: Object.assign({}, VOICE, {consent: true})}));
          await toVoice(pg); await pg.click('#vconsent-go'); await passMic(pg); await pg.waitForFunction(() => !document.getElementById('live-end').disabled);
          await callData(pg, {nombre: 'Ana', telefono: '5500001111', sexo: ''}, 'dc-f'); await pg.waitForSelector('#v-contact.sheet:not([hidden])');
          await pg.check('#c-followup'); await pg.click('#contact-go'); await pg.waitForFunction(() => document.getElementById('v-contact').hidden);
          assert.strictEqual(vlog2.find(l => l.body.action === 'contact').body.followup, true);
          assert.match(await pg.evaluate(() => JSON.parse(window.__sent.filter(m => m.item && m.item.call_id === 'dc-f')[0].item.output).mensaje), /Pregúntalo con cuidado.*Si aplica en su caso/, 'sin sexo ni fecha: con cuidado');
          await pg.close();

          // el servidor rechaza los datos: el error se muestra en la tarjeta, MILA sigue esperando y se puede reintentar
          ({pg, ve: ve2, vlog: vlog2} = await voicePage({voice: Object.assign({}, VOICE, {consent: true}), contactStatus: 422}));
          await toVoice(pg); await pg.click('#vconsent-go'); await passMic(pg); await pg.waitForFunction(() => !document.getElementById('live-end').disabled);
          await callData(pg, {nombre: 'Ana', telefono: '5500001111'}, 'dc-e'); await pg.waitForSelector('#v-contact.sheet:not([hidden])');
          await pg.click('#contact-go'); await pg.waitForSelector('#contact-error:not([hidden])');
          assert.match(await pg.textContent('#contact-error'), /No pudimos validar sus datos/); assert.equal(await pg.isVisible('#v-contact'), true, 'la tarjeta sigue abierta');
          assert.equal(await pg.isDisabled('#contact-go'), false); assert.equal((await pg.textContent('#contact-go')).trim(), 'Son correctos');
          assert.equal(await pg.evaluate(() => window.__sent.filter(m => m.item && m.item.call_id === 'dc-e').length), 0, 'sin confirmación no se le contesta a MILA');
          await pg.close();
          // enlace ya no válido (404) con la tarjeta abierta: se corta la conversación y se muestra el enlace no disponible
          ({pg, ve: ve2} = await voicePage({voice: Object.assign({}, VOICE, {consent: true}), contactStatus: 404}));
          await toVoice(pg); await pg.click('#vconsent-go'); await passMic(pg); await pg.waitForFunction(() => !document.getElementById('live-end').disabled);
          await callData(pg, {nombre: 'Ana', telefono: '5500001111'}, 'dc-n'); await pg.waitForSelector('#v-contact.sheet:not([hidden])'); await pg.click('#contact-go');
          await pg.waitForSelector('#v-error:not([hidden])'); assert.ok(await pg.evaluate(() => window.__pcClosed), 'se cierra la conexión'); assert.equal(await pg.isVisible('#v-contact'), false);
          await pg.close();

          // TERMINAR SIN DATOS: «Terminar y enviar» no envía; se pausa la conversación y se piden los datos escritos; solo entonces se envía
          ({pg, ve: ve2, vlog: vlog2} = await voicePage({voice: Object.assign({}, VOICE, {consent: true})}));
          await toVoice(pg); await pg.click('#vconsent-go'); await passMic(pg); await pg.waitForFunction(() => !document.getElementById('live-end').disabled);
          await pg.evaluate(() => window.__ev({type: 'conversation.item.input_audio_transcription.completed', transcript: 'Me llamo Ana y me duele una muela desde ayer'}));
          await pg.click('#live-end'); await pg.waitForSelector('#v-contact:not([hidden])');
          assert.equal(await pg.isVisible('#v-live'), false); assert.equal(await pg.textContent('#contact-title'), 'Sus datos'); assert.equal((await pg.textContent('#contact-go')).trim(), 'Continuar');
          assert.match(await pg.textContent('#contact-voice-note'), /Para enviar lo que contestó necesitamos sus datos de contacto/); assert.equal(await pg.isVisible('#contact-back'), true);
          assert.equal(await pg.locator('#v-contact.sheet').count(), 0, 'pantalla completa, no tarjeta');
          assert.equal(vlog2.filter(l => l.body.action === 'realtime_finish').length, 0, 'sin datos no se envía nada');
          await pg.waitForFunction(() => true); await pg.waitForTimeout(150);
          assert.equal(vlog2.filter(l => l.body.action === 'realtime_suspend').length, 1, 'la conversación se pausa y se conserva lo dicho');
          assert.equal(await overflow(pg), 0, 'desborde en datos antes de enviar ' + label); await shot(pg, label + '-voz-datos-antes-de-enviar');
          // Volver → «Se cortó/pausó»; desde ahí «Terminar y enviar lo que llevo» vuelve a pedir los datos
          await pg.click('#contact-back'); await pg.waitForSelector('#v-lost:not([hidden])'); assert.equal(await pg.textContent('#lost-title'), 'La conversación se pausó'); assert.match(await pg.textContent('#lost-msg'), /necesitamos sus datos de contacto/);
          await pg.click('#lost-send'); await pg.waitForSelector('#v-contact:not([hidden])'); assert.equal(vlog2.filter(l => l.body.action === 'realtime_finish').length, 0);
          await pg.click('#contact-go'); assert.match(await pg.textContent('#c-nombre-err'), /Escriba su nombre/); assert.equal(vlog2.filter(l => l.body.action === 'contact').length, 0);
          await pg.fill('#c-nombre', 'Ana'); await pg.fill('#c-telefono', '5512345678'); await pg.click('#contact-go');
          await pg.waitForSelector('#v-review:not([hidden])');
          const order = vlog2.map(l => l.body.action).filter(a => ['contact', 'realtime_suspend', 'realtime_finish'].includes(a)); assert.deepEqual(order, ['realtime_suspend', 'contact', 'realtime_finish'], 'primero los datos, después el envío');
          await pg.close();

          // corte de la conexión sin datos → «Terminar y enviar lo que llevo» pide los datos primero; «Continuar con MILA» sigue sin pedirlos escritos
          ({pg, ve: ve2, vlog: vlog2} = await voicePage({voice: Object.assign({}, VOICE, {consent: true})}));
          await toVoice(pg); await pg.click('#vconsent-go'); await passMic(pg); await pg.waitForFunction(() => !document.getElementById('live-end').disabled);
          await pg.evaluate(() => window.__dc.onclose()); await pg.waitForSelector('#v-lost:not([hidden])');
          await pg.click('#lost-send'); await pg.waitForSelector('#v-contact:not([hidden])');
          assert.equal(vlog2.filter(l => l.body.action === 'realtime_finish').length, 0, 'sin datos no se envía tras un corte');
          await pg.click('#contact-back'); await pg.waitForSelector('#v-lost:not([hidden])');
          await pg.click('#lost-resume'); await pg.waitForSelector('#v-live:not([hidden])'); await pg.waitForFunction(() => !document.getElementById('live-end').disabled);
          assert.equal(vlog2.filter(l => l.body.action === 'realtime').length, 2); assert.equal(await pg.isVisible('#v-contact'), false);
          await callData(pg, {nombre: 'Ana', telefono: '5500001111'}, 'dc-r'); await pg.waitForSelector('#v-contact.sheet:not([hidden])');
          // la conversación se corta con la tarjeta abierta: la tarjeta se cierra y no queda tapando «Se cortó la conversación»
          await pg.evaluate(() => window.__dc.onclose()); await pg.waitForSelector('#v-lost:not([hidden])'); assert.equal(await pg.isVisible('#v-contact'), false);
          await pg.close();

          // volver a abrir el enlace con aviso y voz ya aceptados pero SIN datos (cerró la página en plena conversación): se retoma y vuelve a pedirlos por voz
          ({pg, ve: ve2, vlog: vlog2} = await voicePage({voice: Object.assign({}, VOICE, {consent: true})}));
          await pg.goto(base + '/entrevista-inicial.html#t=tok-voz'); await pg.waitForSelector('#v-choose:not([hidden])'); await pg.click('#choose-voice'); await passMic(pg);
          await pg.waitForSelector('#v-live:not([hidden])'); await pg.waitForFunction(() => !document.getElementById('live-end').disabled);
          assert.equal(vlog2.find(l => l.body.action === 'realtime').body.resume, true); assert.equal(vlog2.filter(l => l.body.action === 'contact').length, 0);
          await confirmData(pg); assert.equal(vlog2.filter(l => l.body.action === 'contact').length, 1);
          await pg.close();

          // voz no disponible tras el aviso: se escriben los datos (no se pierde a la persona)
          ({pg, ve: ve2, vlog: vlog2} = await voicePage({voice: Object.assign({}, VOICE, {consent: true}), realtimeStatus: 503}));
          await toVoice(pg); await pg.click('#vconsent-go'); await passMic(pg); await pg.waitForSelector('#choose-error:not([hidden])');
          await pg.click('#choose-write'); await pg.waitForSelector('#v-contact:not([hidden])'); assert.equal(await pg.textContent('#steps'), 'Paso 3 de 4 · Sus datos');
          await pg.close();

          // celular chico: la tarjeta cabe y se desplaza por dentro sin desbordar la página
          if (label === '390') {
            ({pg, ve: ve2} = await voicePage({voice: Object.assign({}, VOICE, {consent: true})}));
            await toVoice(pg); await pg.click('#vconsent-go'); await passMic(pg); await pg.waitForFunction(() => !document.getElementById('live-end').disabled);
            await callData(pg, {nombre: 'María José', apellido: 'López Prueba', telefono: '5598765432', fecha_nacimiento: '1990-05-01', sexo: 'femenino'}, 'dc-s'); await pg.waitForSelector('#v-contact.sheet:not([hidden])');
            assert.equal(await overflow(pg), 0, 'sin desborde horizontal con la tarjeta');
            assert.ok(await pg.evaluate(() => { const e = document.getElementById('v-contact'); return e.scrollHeight >= e.clientHeight && getComputedStyle(e).overflowY === 'auto'; }), 'la tarjeta se desplaza por dentro');
            await pg.evaluate(() => { document.getElementById('v-contact').scrollTop = 9999; });
            assert.equal(await pg.isVisible('#contact-go'), true, 'el botón «Son correctos» se alcanza');
            const bt = await pg.locator('#contact-go').boundingBox(); assert.ok(bt.y + bt.height <= 844 + 1 && bt.height >= 56, 'botón grande y dentro de la pantalla');
            await pg.close();
          }
        }
      }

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

      // casilla marcada: el body de «contact» lleva followup:true
      { const pg = await ctx.newPage(); const flog = []; await publicServer(pg, flog);
        await pg.goto(base + '/entrevista-inicial.html#t=tok-ok'); await pg.waitForSelector('#v-welcome:not([hidden])'); await pg.click('#welcome-go');
        await pg.waitForSelector('#v-notice:not([hidden])'); await pg.check('#notice-check'); await pg.click('#notice-go');
        await pg.waitForSelector('#v-contact:not([hidden])'); await pg.fill('#c-nombre', 'Ana'); await pg.fill('#c-telefono', '5512345678');
        await pg.check('#c-followup'); await pg.click('#contact-go'); await pg.waitForSelector('#v-form:not([hidden])');
        assert.strictEqual(flog.find(l => l.body.action === 'contact').body.followup, true, 'marcada: followup true'); await pg.close(); }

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
      await page.goto(base + '/tests/fixtures/smyl-intake-panel-preview.html'); await page.click('#open'); await page.waitForFunction(() => /Sin acceso/.test((document.querySelector('.ii-body') || {}).textContent || ''));
      assert.match(await page.textContent('.ii-body'), /Sin acceso/); await shot(page, label + '-panel-sin-acceso'); await page.close();

      // --- aviso de urgencia: barra roja, pestaña «Urgencias», teléfono y «Ya la contactamos» (RPC simuladas; datos sintéticos)
      page = await ctx.newPage(); const ue = []; page.on('pageerror', e => ue.push(String(e)));
      await page.route('https://fake-project.supabase.test/functions/v1/smyl-intake-interview', route => json(route, 200, {ok: true, items: []}));
      await page.addInitScript(() => {
        window.__urgent = [{id: 'u1', branch_id: 'b1', branch_name: 'Centro', status: 'in_progress', nombre: 'Marisol', apellido: 'Prueba', telefono: '+52 55 1234 5678', detalle: '<b>Dolor de pecho</b>', at: '2026-12-05T18:00:00Z'}];
        window.__acks = [];
        window.__rpc = (name, args) => {
          if (name === 'smyl_interview_intake_urgent_list') return {data: window.__urgent.slice(), error: null};
          if (name === 'smyl_interview_intake_urgent_ack') { window.__acks.push(args.p_id); window.__urgent = window.__urgent.filter(x => x.id !== args.p_id); return {data: {ok: true}, error: null}; }
          return {data: [], error: null};
        };
      });
      await page.goto(base + '/tests/fixtures/smyl-intake-panel-preview.html');
      await page.evaluate(() => { const b = document.createElement('span'); b.id = 'intake-urgent-badge'; b.style.display = 'none'; document.body.appendChild(b); const l = document.createElement('div'); l.className = 'layout is-visible'; document.body.appendChild(l); });
      await page.waitForSelector('#smyl-urgent-bar', {timeout: 9000});
      assert.match(await page.textContent('#smyl-urgent-bar'), /Urgencia en una entrevista inicial: Marisol Prueba · \+52 55 1234 5678/);
      assert.equal(await page.getAttribute('#smyl-urgent-bar', 'role'), 'alert');
      assert.equal(await page.textContent('#intake-urgent-badge'), '1');
      await page.click('#smyl-urgent-bar button:has-text("Ver")'); await page.waitForSelector('[data-ii-tab=urgent]');
      assert.equal(await page.getAttribute('[data-ii-tab=urgent]', 'aria-selected'), 'true');
      assert.match(await page.textContent('.ii-body'), /MILA le indicó llamar a la clínica o al 911/);
      assert.match(await page.textContent('.ii-body'), /Lo que dijo: <b>Dolor de pecho<\/b>/);
      assert.equal(await page.locator('.ii-body b').count(), 0, 'el texto del servidor no se interpreta como HTML');
      assert.equal(await page.getAttribute('.ii-body a[href^="tel:"]', 'href'), 'tel:+525512345678');
      assert.equal(await overflow(page), 0, 'desborde en urgencias ' + label); await shot(page, label + '-panel-urgencias');
      await page.click('text=Ya la contactamos'); await page.waitForFunction(() => !document.querySelector('#smyl-urgent-bar') && !document.querySelector('[data-ii-tab=urgent]'));
      assert.deepEqual(await page.evaluate(() => window.__acks), ['u1']);
      assert.equal(await page.textContent('#intake-urgent-badge'), '0');
      if (ue.length) problems.push(label + ' urgencias: ' + ue.join(' | '));
      await page.close();

      // --- urgencia de una persona que todavía no dio sus datos (habló con MILA y dijo un síntoma urgente antes de confirmarlos)
      page = await ctx.newPage(); const ue2 = []; page.on('pageerror', e => ue2.push(String(e)));
      await page.route('https://fake-project.supabase.test/functions/v1/smyl-intake-interview', route => json(route, 200, {ok: true, items: []}));
      await page.addInitScript(() => {
        window.__urgent = [{id: 'u9', branch_id: 'b1', branch_name: 'Centro', status: 'in_progress', nombre: null, apellido: null, telefono: null, detalle: 'Dolor de pecho', at: '2026-12-05T18:00:00Z'}];
        window.__rpc = (name, args) => (name === 'smyl_interview_intake_urgent_list' ? {data: window.__urgent.slice(), error: null} : {data: {ok: true}, error: null});
      });
      await page.goto(base + '/tests/fixtures/smyl-intake-panel-preview.html');
      await page.evaluate(() => { const b = document.createElement('span'); b.id = 'intake-urgent-badge'; b.style.display = 'none'; document.body.appendChild(b); const l = document.createElement('div'); l.className = 'layout is-visible'; document.body.appendChild(l); });
      await page.waitForSelector('#smyl-urgent-bar', {timeout: 9000});
      assert.match(await page.textContent('#smyl-urgent-bar'), /Urgencia en una entrevista inicial: Persona sin datos todavía/);
      assert.doesNotMatch(await page.textContent('#smyl-urgent-bar'), /Persona sin nombre|undefined|null/);
      await page.click('#smyl-urgent-bar button:has-text("Ver")'); await page.waitForSelector('[data-ii-tab=urgent]');
      assert.match(await page.textContent('.ii-body'), /Persona sin datos todavía/); assert.match(await page.textContent('.ii-body'), /Aún no dejó su teléfono/); assert.match(await page.textContent('.ii-body'), /Lo que dijo: Dolor de pecho/);
      assert.equal(await page.locator('.ii-body a[href^="tel:"]').count(), 0, 'sin teléfono no hay enlace para llamar');
      assert.equal(await overflow(page), 0, 'desborde en urgencia sin datos ' + label); await shot(page, label + '-panel-urgencia-sin-datos');
      if (ue2.length) problems.push(label + ' urgencia sin datos: ' + ue2.join(' | '));
      await page.close();

      // --- «Sin terminar»: una persona que autorizó (Llamar, Ya la contactamos) y otra que no (sin teléfono); luego «Sin acceso» con 403
      page = await ctx.newPage(); const se = []; page.on('pageerror', e => se.push(String(e)));
      await page.route('https://fake-project.supabase.test/functions/v1/smyl-intake-interview', route => json(route, 200, {ok: true, items: []}));
      await page.addInitScript(() => {
        window.__unf = [
          {id: 'f1', branch_id: 'b1', branch_name: 'Centro', created_at: '2026-12-04T10:00:00Z', expires_at: '2026-12-11T10:00:00Z', last_at: '2026-12-05T18:00:00Z', step: 'voz', followup_ok: true, followup_done_at: null, nombre: 'Marisol', apellido: '<i>Prueba</i>', telefono: '+52 55 1234 5678'},
          {id: 'f2', branch_id: 'b1', branch_name: 'Centro', created_at: '2026-12-04T11:00:00Z', expires_at: '2026-12-11T11:00:00Z', last_at: '2026-12-05T17:00:00Z', step: 'aviso', followup_ok: false, followup_done_at: null, nombre: null, apellido: null, telefono: null},
          {id: 'f3', branch_id: 'b1', branch_name: 'Centro', created_at: '2026-12-04T12:00:00Z', expires_at: '2026-12-11T12:00:00Z', last_at: '2026-12-05T16:00:00Z', step: 'datos_voz', followup_ok: false, followup_done_at: null, nombre: null, apellido: null, telefono: null}];
        window.__dones = []; window.__rems = [];
        window.__rpc = (name, args) => {
          if (name === 'smyl_interview_intake_unfinished_list') return {data: window.__unf, error: null};
          if (name === 'smyl_interview_intake_followup_done') { window.__dones.push(args.p_id); return {data: {ok: true}, error: null}; }
          if (name === 'smyl_interview_intake_followup_reminded') { window.__rems.push(args.p_id); return {data: {ok: true, reminded_at: '2026-12-06T16:30:00Z', reminders: window.__rems.length}, error: null}; }
          return {data: [], error: null};
        };
      });
      await page.goto(base + '/tests/fixtures/smyl-intake-panel-preview.html'); await page.click('#open'); await page.waitForSelector('[data-ii-tab=unfinished]');
      await page.waitForFunction(() => /Sin terminar \(3\)/.test(document.querySelector('[data-ii-tab=unfinished]').textContent));
      const tabs = await page.locator('.ii-tab').allTextContents(); assert.ok(tabs.indexOf('Enlaces') < tabs.findIndex(t => /^Sin terminar/.test(t)) && tabs.findIndex(t => /^Sin terminar/.test(t)) < tabs.findIndex(t => /^Por revisar/.test(t)), 'orden de pestañas');
      await page.click('[data-ii-tab=unfinished]'); await page.waitForSelector('.ii-item');
      assert.equal(await page.locator('.ii-item').count(), 3);
      const rows = await page.locator('.ii-item').allTextContents();
      assert.match(rows[0], /Marisol <i>Prueba<\/i>/); assert.match(rows[0], /Se quedó en: Hablando con MILA/); assert.match(rows[0], /Sucursal: Centro/); assert.match(rows[0], /Última actividad: /); assert.match(rows[0], /Vence: /);
      assert.equal(await page.locator('.ii-body i').count(), 0, 'el texto del servidor no se interpreta como HTML');
      assert.equal(await page.getAttribute('.ii-item:nth-child(1) a[href^="tel:"]', 'href'), 'tel:+525512345678');
      assert.match(await page.textContent('.ii-item:nth-child(1) a'), /Llamar/);
      const wa = await page.getAttribute('.ii-item:nth-child(1) a.ii-wa', 'href');
      assert.match(wa, /^https:\/\/wa\.me\/525512345678\?text=/, 'recordatorio por WhatsApp con lada 52');
      const waText = decodeURIComponent(wa.split('?text=')[1]);
      assert.match(waText, /^Hola Marisol, le escribimos de Centro\. Vimos que empezó su entrevista inicial y no la terminó\. Puede retomarla con el mismo enlace que le enviamos; está disponible hasta el .+\. Si prefiere, con gusto le ayudamos por teléfono\.$/);
      assert.equal(await page.getAttribute('.ii-item:nth-child(1) a.ii-wa', 'rel'), 'noopener noreferrer');
      assert.match(rows[1], /Todavía no deja sus datos/); assert.match(rows[1], /Se quedó en: Aviso de privacidad/);
      assert.equal(await page.locator('.ii-item:nth-child(2) a').count(), 0, 'sin teléfono si no autorizó'); assert.doesNotMatch(rows[1], /5512|\+52/);
      assert.equal(await page.locator('.ii-item:nth-child(2) button').count(), 0, 'sin botón si no autorizó');
      assert.match(rows[2], /Persona sin identificar/); assert.match(rows[2], /Se quedó en: Diciendo sus datos a MILA/); assert.match(rows[2], /Todavía no deja sus datos/); assert.doesNotMatch(rows[2], /5512|\+52/); assert.equal(await page.locator('.ii-item:nth-child(3) a, .ii-item:nth-child(3) button').count(), 0);
      assert.equal(await overflow(page), 0, 'desborde en sin terminar ' + label); await shot(page, label + '-panel-sin-terminar');
      // Tocar «Recordarle por WhatsApp» abre WhatsApp (aquí se bloquea la navegación) y además lo anota en SMYL; la fila muestra cuándo.
      assert.doesNotMatch(rows[0], /Recordatorio por WhatsApp:/);
      await page.evaluate(() => document.addEventListener('click', (e) => { if (e.target.closest('a.ii-wa')) e.preventDefault(); }, true));
      await page.click('.ii-item:nth-child(1) a.ii-wa'); await page.waitForFunction(() => /Recordatorio por WhatsApp:/.test(document.querySelector('.ii-body').textContent));
      assert.deepEqual(await page.evaluate(() => window.__rems), ['f1']);
      assert.match(await page.textContent('.ii-item:nth-child(1) a.ii-wa'), /Recordarle otra vez/);
      await page.click('.ii-item:nth-child(1) a.ii-wa'); await page.waitForFunction(() => /\(2 veces\)/.test(document.querySelector('.ii-body').textContent));
      assert.equal(await overflow(page), 0, 'desborde con recordatorio anotado ' + label); await shot(page, label + '-panel-sin-terminar-recordado');
      await page.click('text=Ya la contactamos'); await page.waitForFunction(() => /Contactada/.test(document.querySelector('.ii-body').textContent));
      assert.deepEqual(await page.evaluate(() => window.__dones), ['f1']); assert.equal(await page.locator('text=Ya la contactamos').count(), 0);
      if (se.length) problems.push(label + ' sin terminar: ' + se.join(' | '));
      await page.close();
      page = await ctx.newPage();
      await page.route('https://fake-project.supabase.test/functions/v1/smyl-intake-interview', route => json(route, 200, {ok: true, items: []}));
      await page.addInitScript(() => { window.__rpc = (name) => (name === 'smyl_interview_intake_unfinished_list' ? {data: null, error: {code: '42501'}} : {data: [], error: null}); });
      await page.goto(base + '/tests/fixtures/smyl-intake-panel-preview.html'); await page.click('#open'); await page.waitForSelector('[data-ii-tab=unfinished]'); await page.click('[data-ii-tab=unfinished]');
      await page.waitForFunction(() => /Sin acceso/.test(document.querySelector('.ii-body').textContent));
      assert.equal(await page.locator('.ii-item').count(), 0); await page.close();

      // --- Resumen: métricas de abandono (solo conteos; RPC simulada con datos sintéticos)
      page = await ctx.newPage();
      await page.route('https://fake-project.supabase.test/functions/v1/smyl-intake-interview', route => json(route, 200, {ok: true, items: []}));
      await page.addInitScript(() => {
        window.__mlog = [];
        window.__rpc = (name, args) => {
          if (name !== 'smyl_interview_intake_metrics') return {data: [], error: null};
          window.__mlog.push(args.p_days);
          if (args.p_days === 90) return {data: {days: 90, created: 0, opened: 0, privacy: 0, contact: 0, voice: 0, submitted: 0, reviewed: 0, stage2_skipped: 0, urgent: 0, revoked: 0, expired_unsent: 0, stopped: {aviso: 0, datos: 0, preguntas: 0, voz: 0, cortada: 0, resumen: 0}}, error: null};
          const k = args.p_days === 7 ? 1 : 4;
          // Con 30 días el servidor ya manda los conteos de seguimiento; con 7 días simula la base sin la migración nueva.
          const seg = args.p_days === 30 ? {reminded: 10, reminded_submitted: 3, contacted: 0, contacted_submitted: 0} : {};
          return {data: Object.assign(seg, {days: args.p_days, created: 20 * k, opened: 15 * k, privacy: 12 * k, contact: 10 * k, voice: 6 * k, submitted: 8 * k, reviewed: 5 * k, stage2_skipped: 2 * k, urgent: 1 * k, revoked: 1 * k, expired_unsent: 3 * k,
            stopped: {aviso: 2 * k, datos: 1 * k, datos_voz: 1 * k, preguntas: 0, voz: 1 * k, cortada: 1 * k, resumen: 0}}), error: null};
        };
      });
      await page.goto(base + '/tests/fixtures/smyl-intake-panel-preview.html'); await page.click('#open'); await page.waitForSelector('[data-ii-tab=metrics]');
      assert.equal((await page.locator('.ii-tab').allTextContents()).pop(), 'Resumen', 'pestaña Resumen al final');
      await page.click('[data-ii-tab=metrics]'); await page.waitForSelector('.ii-funnel');
      assert.deepEqual(await page.evaluate(() => window.__mlog), [30], 'por defecto 30 días');
      assert.equal(await page.getAttribute('[data-ii-days="30"]', 'aria-pressed'), 'true');
      let mt = await page.textContent('.ii-metrics');
      assert.match(mt, /Enlaces creados80 · 100%/); assert.match(mt, /Abiertos60 · 75%/); assert.match(mt, /Aceptaron el aviso48 · 60%/); assert.match(mt, /Dejaron sus datos40 · 50%/); assert.match(mt, /Enviadas32 · 40%/);
      assert.match(mt, /Aviso de privacidad8/); assert.match(mt, /Diciendo sus datos a MILA4/); assert.match(mt, /Hablando con MILA4/); assert.match(mt, /Vencieron sin enviar12/); assert.match(mt, /Eligieron hablar con MILA24/); assert.match(mt, /Enviaron sin la segunda parte8/); assert.match(mt, /Urgencias4/);
      assert.equal(await page.locator('.ii-bar-fill').nth(3).evaluate(e => e.style.width), '50%');
      assert.match(mt, /Les mandaron recordatorio por WhatsApp10 · terminaron después: 3 \(30%\)/); assert.match(mt, /Marcadas «Ya la contactamos»0/);
      assert.equal(await overflow(page), 0, 'desborde en resumen ' + label); await shot(page, label + '-panel-resumen');
      await page.click('[data-ii-days="7"]'); await page.waitForFunction(() => /Enlaces creados20 · 100%/.test(document.querySelector('.ii-metrics').textContent));
      assert.deepEqual(await page.evaluate(() => window.__mlog), [30, 7], 'cambiar de periodo llama la RPC con p_days');
      assert.match(await page.textContent('.ii-metrics'), /Todavía no disponible: falta actualizar la base de datos\./, 'sin los conteos nuevos lo dice, no muestra cero');
      assert.equal(await page.getAttribute('[data-ii-days="7"]', 'aria-pressed'), 'true');
      await page.click('[data-ii-days="90"]'); await page.waitForFunction(() => /Todavía no hay entrevistas en este periodo/.test(document.querySelector('.ii-metrics').textContent));
      assert.equal(await page.locator('.ii-funnel').count(), 0, 'sin embudo cuando no hay entrevistas'); assert.deepEqual(await page.evaluate(() => window.__mlog), [30, 7, 90]);
      await page.close();
      page = await ctx.newPage();
      await page.route('https://fake-project.supabase.test/functions/v1/smyl-intake-interview', route => json(route, 200, {ok: true, items: []}));
      await page.addInitScript(() => { window.__rpc = (name) => (name === 'smyl_interview_intake_metrics' ? {data: null, error: {code: '42501'}} : {data: [], error: null}); });
      await page.goto(base + '/tests/fixtures/smyl-intake-panel-preview.html'); await page.click('#open'); await page.waitForSelector('[data-ii-tab=metrics]'); await page.click('[data-ii-tab=metrics]');
      await page.waitForFunction(() => /Sin acceso/.test(document.querySelector('.ii-body').textContent));
      assert.equal(await page.locator('.ii-funnel').count(), 0); assert.doesNotMatch(await page.textContent('.ii-metrics'), /· 0%/); await page.close();
      page = await ctx.newPage();
      await page.route('https://fake-project.supabase.test/functions/v1/smyl-intake-interview', route => json(route, 200, {ok: true, items: []}));
      await page.addInitScript(() => { window.__rpc = (name) => (name === 'smyl_interview_intake_metrics' ? {data: null, error: {code: 'XX000'}} : {data: [], error: null}); });
      await page.goto(base + '/tests/fixtures/smyl-intake-panel-preview.html'); await page.click('#open'); await page.waitForSelector('[data-ii-tab=metrics]'); await page.click('[data-ii-tab=metrics]');
      await page.waitForSelector('.ii-metrics .ii-error'); assert.match(await page.textContent('.ii-metrics .ii-error'), /No se pudo completar/); await page.close();

      // --- fase 2: por revisar (RPC simuladas en la página; datos sintéticos)
      const reviewItems = () => [
        {id: 'i2', branch_id: 'b2', branch_name: 'Norte', status: 'submitted', created_at: '2026-12-01T10:00:00Z', expires_at: '2026-12-08T10:00:00Z', submitted_at: '2026-12-02T12:00:00Z', contact_name: 'Luis Ejemplo', has_answers: true, possible_duplicate: true, linked_patient_id: null},
        {id: 'i4', branch_id: 'b1', branch_name: 'Centro', status: 'submitted', created_at: '2026-12-01T09:00:00Z', expires_at: '2026-12-08T10:00:00Z', submitted_at: '2026-12-02T09:00:00Z', contact_name: 'Rosa Prueba', has_answers: true, possible_duplicate: false, linked_patient_id: null},
        {id: 'i5', branch_id: 'b1', branch_name: 'Centro', status: 'accepted', created_at: '2026-11-30T09:00:00Z', expires_at: '2026-12-07T10:00:00Z', submitted_at: '2026-12-01T09:00:00Z', contact_name: 'Marta Aceptada', has_answers: true, possible_duplicate: false, linked_patient_id: 'p-acc'},
        {id: 'i6', branch_id: 'b1', branch_name: 'Centro', status: 'sent', created_at: '2026-12-04T10:00:00Z', expires_at: '2026-12-11T10:00:00Z', submitted_at: null, contact_name: null, has_answers: false, possible_duplicate: false, linked_patient_id: null}];
      const mountReview = async (qs, forbid) => {
        const pg = await ctx.newPage(); const errs = []; pg.on('console', m => { if (m.type() === 'error' && !(forbid && /403/.test(m.text()))) errs.push(m.text()); }); pg.on('pageerror', e => errs.push(String(e)));
        await pg.route('https://fake-project.supabase.test/functions/v1/smyl-intake-interview', route => json(route, 200, {ok: true, items: reviewItems()}));
        await pg.addInitScript((forbidGet) => {
          window.__rpcLog = [];
          const detail = id => ({ok: true, id, status: id === 'i5' ? 'accepted' : 'submitted', branch_name: 'Norte', submitted_at: '2026-12-02T12:00:00Z', privacy_consent_at: '2026-12-02T11:58:00Z', privacy_notice_version: 'smyl-integral-2026-11-v3', linked_patient_id: id === 'i5' ? 'p-acc' : null,
            contact: {nombre: 'Luis <b>negrita</b>', apellido: 'Ejemplo', telefono: '5512340000', email: 'luis@example.test', fecha_nacimiento: '1990-05-01', genero: 'masculino'},
            answers: {source: 'form', updated_at: '2026-12-02T12:00:00Z', needs_review: ['Refiere dolor intenso (8/10 o más): valorar prioridad de la cita.'], follow_ups: ['Confirmar dosis de los medicamentos que refirió'],
              coverage: {alerts: 'yes', allergies: 'yes', conditions: 'no', medications: 'not_asked', surgeries: 'unknown', dental: 'yes', habits: 'not_asked'},
              document: {alerts: ['<img src=x onerror="window.__xss=1">'], allergy_records: [{substance: 'Penicilina', reaction: 'Ronchas', severity: 'high'}], condition_records: [], medication_records: [], surgery_records: [], dental_history: 'Motivo de consulta: limpieza.', habits: '', emergency_contact: 'Ana · 5599990000', notes: ''}}});
          window.__rpc = (name, args) => {
            window.__rpcLog.push({name, args});
            if (name === 'smyl_interview_intake_get') return forbidGet ? {data: null, error: {code: '42501'}} : {data: detail(args.p_id), error: null};
            if (name === 'smyl_interview_intake_accept') {
              if (new URLSearchParams(location.search).get('dup') === '1' && !args.p_force_new && !args.p_link_existing) return {data: {ok: false, reason: 'duplicates', matches: [{id: 'p-exist', nombre: 'Luis Existente'}], hidden_matches: 1}, error: null};
              if (args.p_link_existing) return {data: {ok: true, patient_id: args.p_link_existing, already: false, created: false, has_answers: true}, error: null};
              return {data: {ok: true, patient_id: 'p-new', already: false, created: true, has_answers: true}, error: null};
            }
            if (name === 'smyl_interview_intake_reject' && new URLSearchParams(location.search).get('urg') === '1') return {data: null, error: {code: '55000', message: 'x'}};
            return {data: {ok: true}, error: null};
          };
        }, !!forbid);
        await pg.goto(base + '/tests/fixtures/smyl-intake-panel-preview.html' + qs); await pg.click('#open'); await pg.waitForSelector('.ii-item');
        return {pg, errs};
      };
      {
        let {pg, errs} = await mountReview('?dup=1');
        assert.match(await pg.textContent('[data-ii-tab=review]'), /Por revisar \(3\)/, 'cuenta enviadas y aceptadas con respuestas');
        await pg.click('[data-ii-tab=review]');
        assert.equal(await pg.locator('.ii-item').count(), 3); assert.match(await pg.textContent('.ii-dialog'), /Posible duplicado/);
        assert.doesNotMatch(await pg.textContent('.ii-dialog'), /Enviado/, 'los enlaces sin enviar no aparecen en la bandeja');
        assert.equal(await overflow(pg), 0, 'desborde en bandeja ' + label); await shot(pg, label + '-revisar-lista');
        await pg.click('.ii-item:has-text("Luis Ejemplo") .ii-review'); await pg.waitForSelector('.ii-detail dl');
        const txt = await pg.textContent('.ii-detail');
        assert.match(txt, /Luis <b>negrita<\/b> Ejemplo/, 'el texto del servidor se pinta como texto'); assert.equal(await pg.locator('.ii-detail b').count(), 0);
        assert.equal(await pg.evaluate(() => window.__xss), undefined, 'ninguna etiqueta del servidor se ejecuta');
        assert.match(txt, /Penicilina · Ronchas \(grave\)/); assert.match(txt, /Sin responder/); assert.match(txt, /No sabe/); assert.match(txt, /valorar prioridad/); assert.match(txt, /Falta confirmar en consulta/);
        assert.match(txt, /Crear paciente con estas respuestas/); assert.equal(await pg.locator('[data-ii-discard]').count(), 1);
        assert.equal(await overflow(pg), 0, 'desborde en detalle ' + label); await shot(pg, label + '-revisar-detalle');
        // duplicado: no crea; muestra coincidencia y «Sin acceso» para lo que no puede ver
        await pg.click('[data-ii-accept]'); await pg.waitForSelector('.ii-dups');
        const dups = await pg.textContent('.ii-dups'); assert.match(dups, /Luis Existente/); assert.match(dups, /Sin acceso/);
        assert.equal(await pg.isDisabled('[data-ii-accept]'), true); await shot(pg, label + '-revisar-duplicado');
        await pg.click('[data-ii-link-patient=p-exist]'); await pg.waitForSelector('.ii-result');
        assert.match(await pg.textContent('.ii-result'), /vinculada al paciente/);
        const linkCall = await pg.evaluate(() => window.__rpcLog.filter(c => c.name === 'smyl_interview_intake_accept').map(c => c.args));
        assert.deepEqual(linkCall, [{p_id: 'i2', p_force_new: false, p_link_existing: null}, {p_id: 'i2', p_force_new: false, p_link_existing: 'p-exist'}]);
        await pg.click('[data-ii-open-history]'); await pg.waitForFunction(() => window.__applied);
        const ap = await pg.evaluate(() => ({calls: window.__calls, applied: window.__applied, open: document.querySelector('#smyl-intake-dialog').open}));
        assert.deepEqual(ap.calls, [['cargar'], ['ver', 'p-exist']]); assert.equal(ap.open, false, 'el diálogo se cierra al abrir la ficha');
        assert.equal(ap.applied.patient, 'p-exist'); assert.equal(ap.applied.meta.interviewId, 'i2'); assert.equal(ap.applied.answers.document.allergy_records[0].substance, 'Penicilina');
        assert.equal(await pg.evaluate(() => JSON.stringify([localStorage, sessionStorage, location.href]).includes('Penicilina')), false, 'las respuestas no van a almacenamiento ni a la URL');
        // al guardar la historia con ese borrador, se libera la copia temporal
        await pg.evaluate(() => dispatchEvent(new CustomEvent('smyl:mila-history-saved', {detail: {interviewId: 'i2', patient: 'p-exist'}})));
        await pg.waitForFunction(() => window.__rpcLog.some(c => c.name === 'smyl_interview_intake_release'));
        assert.deepEqual(await pg.evaluate(() => window.__rpcLog.filter(c => c.name === 'smyl_interview_intake_release').map(c => c.args)), [{p_id: 'i2'}]);
        await pg.evaluate(() => dispatchEvent(new CustomEvent('smyl:mila-history-saved', {detail: {interviewId: 'otro', patient: 'p'}})));
        await pg.waitForTimeout(100); assert.equal(await pg.evaluate(() => window.__rpcLog.filter(c => c.name === 'smyl_interview_intake_release').length), 1, 'solo libera lo que este panel abrió');
        if (errs.length) problems.push(label + ' revisión: ' + errs.join(' | '));
        await pg.close();
        // sin duplicado: crea; descartar pide confirmación
        ({pg, errs} = await mountReview(''));
        await pg.click('[data-ii-tab=review]'); await pg.click('.ii-item:has-text("Rosa Prueba") .ii-review'); await pg.waitForSelector('[data-ii-accept]');
        await pg.click('[data-ii-accept]'); await pg.waitForSelector('.ii-result'); assert.match(await pg.textContent('.ii-result'), /Paciente creado/);
        await pg.click('[data-ii-open-patient]'); await pg.waitForFunction(() => window.__calls.length === 2);
        assert.deepEqual(await pg.evaluate(() => window.__calls), [['cargar'], ['ver', 'p-new']]); assert.equal(await pg.evaluate(() => window.__applied), null, 'abrir solo la ficha no abre el editor');
        await pg.click('#open'); await pg.click('[data-ii-tab=review]'); await pg.click('.ii-item:has-text("Rosa Prueba") .ii-review'); await pg.waitForSelector('[data-ii-discard]');
        let confirmText = ''; pg.once('dialog', d => { confirmText = d.message(); d.dismiss(); });
        await pg.click('[data-ii-discard]'); assert.match(confirmText, /Se borrarán/); assert.equal(await pg.evaluate(() => window.__rpcLog.filter(c => c.name === 'smyl_interview_intake_reject').length), 0, 'cancelar no descarta');
        pg.once('dialog', d => d.accept()); await pg.click('[data-ii-discard]'); await pg.waitForSelector('.ii-notice');
        assert.deepEqual(await pg.evaluate(() => window.__rpcLog.filter(c => c.name === 'smyl_interview_intake_reject').map(c => c.args)), [{p_id: 'i4'}]);
        // una entrevista aceptada con respuestas ofrece abrir la historia y borrar la copia
        await pg.click('.ii-item:has-text("Marta Aceptada") .ii-review'); await pg.waitForSelector('[data-ii-open-history]');
        assert.equal(await pg.locator('[data-ii-accept]').count(), 0); assert.equal(await pg.locator('[data-ii-release]').count(), 1);
        if (errs.length) problems.push(label + ' revisión 2: ' + errs.join(' | '));
        await pg.close();
        // urgencia sin atender: descartar se rechaza con el aviso, no con «revisa tu conexión»
        ({pg, errs} = await mountReview('?urg=1'));
        await pg.click('[data-ii-tab=review]'); await pg.click('.ii-item:has-text("Rosa Prueba") .ii-review'); await pg.waitForSelector('[data-ii-discard]');
        pg.once('dialog', d => d.accept()); await pg.click('[data-ii-discard]');
        await pg.waitForFunction(() => /urgencia sin atender/.test((document.querySelector('.ii-detail') || {}).textContent || ''));
        const urgTxt = await pg.textContent('.ii-detail');
        assert.match(urgTxt, /Hay una urgencia sin atender en esta entrevista\. Márcala «Ya la contactamos» en «Urgencias» y vuelve a intentarlo\./);
        assert.doesNotMatch(urgTxt, /Revisa tu conexión/);
        if (errs.length) problems.push(label + ' revisión urgencia: ' + errs.join(' | '));
        await pg.close();
        // sin acceso: un bloque sin permiso lo dice
        ({pg, errs} = await mountReview('', true));
        await pg.click('[data-ii-tab=review]'); await pg.click('.ii-item .ii-review'); await pg.waitForSelector('.ii-detail .ii-error');
        assert.match(await pg.textContent('.ii-detail'), /Sin acceso/); assert.equal(await pg.locator('[data-ii-accept]').count(), 0); await shot(pg, label + '-revisar-sin-acceso');
        if (errs.length) problems.push(label + ' revisión 3: ' + errs.join(' | '));
        await pg.close();
      }
      await ctx.close();
    }
  } finally { await browser.close(); srv.close(); }
  if (problems.length) { console.error('Errores de consola:\n' + problems.join('\n')); process.exit(1); }
  console.log('OK: flujo feliz pair→consent→contact→submit, elegir voz primero, reentrada, errores y panel en 1280 y 390 px sin desborde ni errores de consola.');
})().catch(e => { console.error(e); process.exit(1); });
