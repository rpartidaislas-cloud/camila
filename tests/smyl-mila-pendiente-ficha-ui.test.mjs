// Ficha del paciente: aviso «MILA tiene respuestas de … sin pasar al expediente» (migración 20270204100000) en la app real (app.html)
// con el doble de Supabase de tests/qa/fake-supabase-agenda.js. Fija: aviso con «Revisar y guardar» y «Descartar respuestas»; «Sin acceso»
// cuando el servidor oculta las respuestas; función aún no aplicada no rompe la ficha; todo con textContent; líneas «Dijo en la
// entrevista» en la Historia; al guardar la historia con ese borrador se llama patient_done; si falla, la historia ya quedó guardada;
// salir del editor sin guardar deja el aviso. Los datos son sintéticos.
// SMYL_MUTATE=sin_done (no llama patient_done al guardar) | sin_confirmar (descarta sin preguntar) | con_html (pinta con innerHTML)
// debe tumbar la prueba.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };
const MUTATE = process.env.SMYL_MUTATE || '';
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
let p360 = read('smyl-patient-360.js');
const mutate = (from, to) => { assert.ok(p360.includes(from), 'mutación no aplicable: ' + from); p360 = p360.split(from).join(to); };
if (MUTATE === 'sin_done') mutate('finishMilaPending(s,doneId);}', '}');
else if (MUTATE === 'sin_confirmar') mutate("if(!window.confirm('¿Descartar las respuestas de MILA?", "if(false&&!window.confirm('¿Descartar las respuestas de MILA?");
else if (MUTATE === 'con_html') mutate("title.textContent='MILA tiene respuestas de '+who+' del '+date(p.submitted_at)+' sin pasar al expediente';", "title.innerHTML='MILA tiene respuestas de '+who+' del '+date(p.submitted_at)+' sin pasar al expediente';");
else if (MUTATE === 'sin_confirm_sucio') mutate("if(open&&open.dataset.dirty==='1'&&!window.confirm(", "if(false&&!window.confirm(");
else if (MUTATE) assert.fail('mutación desconocida: ' + MUTATE);

test('contrato estático: versiones, copias idénticas, sin HTML del servidor y sin guardar nada por sí solo', () => {
  const app = read('app.html'), sw = read('sw.js');
  for (const f of ['app.html', 'sw.js', 'smyl-patient-360.js', 'smyl-patient-360.css']) assert.equal(read('mobile/www/' + f), read(f), 'copia idéntica: ' + f);
  assert.match(app, /smyl-patient-360\.js\?v=87\b/); assert.match(app, /smyl-patient-360\.css\?v=49\b/);
  assert.ok(sw.includes("'/camila/smyl-patient-360.js?v=87'") && sw.includes("'/camila/smyl-patient-360.css?v=49'"));
  assert.match(sw.split('\n')[2], /-mila-pendiente-v1(?:-[a-z0-9]+)*';$/);
  const js = p360; // el que sirve la prueba (con la mutación, si hay)
  const a = js.indexOf('function milaSaid('), b = js.indexOf('window.SmylPatientHistoryMila=Object.freeze');
  const bloque = js.slice(a, b);
  assert.ok(a > 0 && b > a);
  assert.doesNotMatch(bloque, /innerHTML|insertAdjacentHTML|outerHTML/, 'el aviso usa textContent, nunca HTML');
  assert.match(bloque, /smyl_interview_intake_patient_pending/); assert.match(bloque, /smyl_interview_intake_patient_done/);
  assert.doesNotMatch(bloque, /smyl_save_patient_history|localStorage|sessionStorage/, 'solo «Guardar historia» escribe el expediente; las respuestas no se guardan en el navegador');
});

// Doble de Supabase del humo de agenda, con un gancho para responder rpc: window.__rpcHook(nombre, args) → respuesta o undefined.
let fake = read('tests/qa/fake-supabase-agenda.js');
const RPC = "rpc:async(name,args)=>{window.__calls.push(['rpc',name,args]);";
assert.ok(fake.includes(RPC), 'el doble de Supabase cambió: falta el punto del gancho rpc');
fake = fake.split(RPC).join(RPC + 'if(window.__rpcHook){const h=window.__rpcHook(name,args);if(h!==undefined)return h;}');
assert.ok(fake.includes('window.__db=db;'));
fake = fake.replace('window.__db=db;', 'db.smyl_patient_histories=[];db.smyl_clinical_notes=[];db.smyl_patient_files=[];window.__db=db;');

const server = http.createServer((req, res) => {
  let rel = decodeURIComponent(req.url.split('?')[0]); if (rel === '/') rel = '/app.html';
  if (rel === '/smyl-patient-360.js') { res.writeHead(200, { 'content-type': MIME['.js'] }); return res.end(p360); }
  const file = path.resolve(root, '.' + rel);
  if (!file.startsWith(root + path.sep)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (error, body) => {
    if (error) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' }); res.end(body);
  });
});
let browser, skipReason, base;
before(async () => {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = 'http://127.0.0.1:' + server.address().port;
  try { browser = await require('playwright').chromium.launch({ executablePath: process.env.SMYL_CHROMIUM }); }
  catch (error) { if (process.env.SMYL_CHROMIUM) throw error; skipReason = 'Se necesita Playwright con Chromium.'; }
});
after(async () => { await browser?.close(); server.closeAllConnections?.(); await new Promise((resolve) => server.close(resolve)); });

const P3 = 'p3000000-0000-4000-8000-000000000003';
const IID = '11111111-1111-4111-8111-111111111111';
const XSS = '<img src=x onerror="window.__pwn=1">';
const ANSWERS = {
  document: { alerts: ['Toma anticoagulante de prueba ' + XSS], alerts_status: 'yes', allergy_records: [], allergies_status: 'no', condition_records: [], conditions_status: 'pending',
    medication_records: [{ name: 'Losartán de prueba', dose: '50 mg', frequency: '', changed_at: '' }], medications_status: 'yes', surgery_records: [], surgeries_status: 'pending',
    dental_history: 'Motivo de consulta: dolor de muela de prueba.', dental_status: 'yes', habits: '', habits_status: 'pending', emergency_contact: 'Contacto Prueba · 55 0000 0000' },
  evidence: [], needs_review: [], follow_ups: [], source: 'form', updated_at: '2026-12-10T10:00:00Z',
  coverage: { alerts: 'yes', allergies: 'no', conditions: 'not_asked', medications: 'yes', surgeries: 'unknown', dental: 'yes', habits: 'not_asked' },
};
const PENDING = { ok: true, pending: true, id: IID, submitted_at: '2026-12-10T10:00:00Z', reviewed_at: '2026-12-11T10:00:00Z', retention_expires_at: '2027-01-10T10:00:00Z',
  privacy_consent_at: '2026-12-10T09:55:00Z', answers: ANSWERS, answers_hidden: false, can_discard: true };

async function abrir(t, { onDialog } = {}) {
  const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1400, height: 900 } });
  t.after(() => ctx.close());
  const page = await ctx.newPage(); page.setDefaultTimeout(10000);
  const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  page.on('dialog', (d) => (onDialog ? onDialog(d) : d.dismiss()));
  await page.route('**/*', (r) => {
    const u = r.request().url();
    if (u.includes('@supabase/supabase-js') || u.includes('/vendor/supabase-js-')) return r.fulfill({ status: 200, contentType: 'text/javascript', body: fake });
    return u.startsWith(base) ? r.continue() : r.abort();
  });
  await page.goto(base + '/app.html', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => typeof window.verPaciente === 'function' && window.tenantId);
  await page.waitForTimeout(1200);
  return { page, errors };
}
// Instala el gancho (qué responde el servidor) y abre la ficha; devuelve cuando la ficha terminó de cargar.
async function ficha(page, pending) {
  await page.evaluate(({ pid, pending, IID }) => {
    window.__done = []; window.__saved = []; window.__failDone = false;
    window.__rpcHook = (name, args) => {
      if (name === 'smyl_interview_intake_patient_pending') {
        if (pending === 'missing') return { data: null, error: { code: 'PGRST202', message: 'Could not find the function public.smyl_interview_intake_patient_pending' } };
        return { data: pending, error: null };
      }
      if (name === 'smyl_interview_intake_patient_done') {
        window.__done.push(args);
        return window.__failDone ? { data: null, error: window.__failDone === 'otro' ? { code: 'XX000', message: 'falla de prueba' } : { code: '55000', message: 'Hay una urgencia sin atender en esta entrevista.' } } : { data: { ok: true }, error: null };
      }
      if (name === 'smyl_save_patient_history') {
        window.__saved.push(args);
        return { data: { patient_id: args.p_patient_id, revision: 1, document: args.p_document, updated_at: new Date().toISOString(), updated_by: window.tenantId }, error: null };
      }
      return undefined;
    };
    window.verPaciente(pid);
  }, { pid: P3, pending, IID });
  await page.waitForFunction(() => { const r = document.querySelector('.p360-root'); return r && window.SmylPatientHistoryMila && window.SmylPatientHistoryMila.available(window.tenantId, r.dataset.patientId); });
  await page.waitForTimeout(400);
}
const banner = () => { const b = document.querySelector('.p360-root [data-p360-mila-pending]'); return b ? { hidden: b.hidden, text: b.textContent, botones: Array.from(b.querySelectorAll('button')).map((x) => x.textContent), imgs: b.querySelectorAll('img').length } : null; };

test('con respuestas pendientes: aviso con «Revisar y guardar» y «Descartar respuestas», texto sin HTML', async (t) => {
  if (skipReason) return t.skip(skipReason);
  const { page, errors } = await abrir(t);
  await ficha(page, PENDING);
  const b = await page.evaluate(banner);
  assert.equal(b.hidden, false);
  assert.match(b.text, /MILA tiene respuestas de .* del .*10 dic.* sin pasar al expediente/);
  assert.match(b.text, /Nada entra al expediente hasta que revises y pulses «Guardar historia»/);
  assert.deepEqual(b.botones, ['Revisar y guardar', 'Descartar respuestas']);
  const calls = await page.evaluate(() => window.__calls.filter((c) => c[1] === 'smyl_interview_intake_patient_pending'));
  assert.equal(calls.length, 1); assert.deepEqual(calls[0][2], { p_patient: P3 });
  // el aviso está arriba de las pestañas y se ve en Resumen, Consulta e Historia
  for (const tab of ['overview', 'visits', 'history']) {
    await page.click(`.p360-root [data-p360-tab="${tab}"]`); await page.waitForTimeout(150);
    assert.equal(await page.evaluate(() => document.querySelector('.p360-root [data-p360-mila-pending]').getClientRects().length > 0), true, 'visible en ' + tab);
  }
  assert.equal(await page.evaluate(() => window.__pwn), undefined, 'ningún HTML del servidor se ejecuta');
  assert.deepEqual(await page.evaluate(() => window.__saved), [], 'ver el aviso no guarda nada');
  assert.deepEqual(errors, []);
});

test('Historia: «Dijo en la entrevista» bajo lo por confirmar, «No» explícito, «No se preguntó» y todo con textContent', async (t) => {
  if (skipReason) return t.skip(skipReason);
  const { page, errors } = await abrir(t);
  await ficha(page, PENDING);
  await page.click('.p360-root [data-p360-tab="history"]'); await page.waitForTimeout(200);
  const said = await page.evaluate(() => Array.from(document.querySelectorAll('.p360-root [data-p360-panel="history"] .p360-hc-said p')).map((p) => p.textContent));
  const has = (re) => assert.ok(said.some((l) => re.test(l)), String(re) + ' en ' + JSON.stringify(said));
  has(/^Alergias: Dijo en la entrevista: no tiene alergias\.$/);
  has(/^Alertas médicas: Dijo en la entrevista: Toma anticoagulante de prueba <img src=x onerror="window\.__pwn=1">\.$/);
  has(/^Condiciones médicas: No se preguntó en la entrevista\.$/);
  has(/^Medicamentos actuales: Dijo en la entrevista: Losartán de prueba · 50 mg\.$/);
  has(/^Cirugías y hospitalizaciones: Dijo en la entrevista: no sabe o prefirió no responder\.$/);
  has(/^Antecedentes dentales: Dijo en la entrevista: Motivo de consulta: dolor de muela de prueba\.$/);
  has(/^Hábitos relevantes: No se preguntó en la entrevista\.$/);
  has(/^Contacto de emergencia: Dijo en la entrevista: Contacto Prueba · 55 0000 0000\.$/);
  assert.equal(await page.evaluate(() => document.querySelectorAll('.p360-root .p360-hc-said img, .p360-root [data-p360-mila-pending] img').length), 0);
  assert.equal(await page.evaluate(() => window.__pwn), undefined);
  assert.deepEqual(errors, []);
});

test('el servidor oculta las respuestas: «Sin acceso», sin botones ni líneas de la entrevista', async (t) => {
  if (skipReason) return t.skip(skipReason);
  const { page, errors } = await abrir(t);
  await ficha(page, { ok: true, pending: true, id: IID, submitted_at: '2026-12-10T10:00:00Z', answers: null, answers_hidden: true });
  const b = await page.evaluate(banner);
  assert.equal(b.hidden, false);
  assert.equal(b.text.trim(), 'MILA tiene respuestas de esta persona · Sin acceso');
  assert.deepEqual(b.botones, []);
  await page.click('.p360-root [data-p360-tab="history"]'); await page.waitForTimeout(150);
  assert.equal(await page.evaluate(() => document.querySelectorAll('.p360-root .p360-hc-said').length), 0);
  assert.deepEqual(errors, []);
});

test('sin pendientes o con la función del servidor aún sin aplicar: la ficha carga igual y no hay aviso', async (t) => {
  if (skipReason) return t.skip(skipReason);
  for (const caso of [{ ok: true, pending: false }, 'missing']) {
    const { page, errors } = await abrir(t);
    await ficha(page, caso);
    const b = await page.evaluate(banner);
    assert.equal(b.hidden, true, JSON.stringify(caso));
    assert.equal(await page.evaluate(() => !!document.querySelector('.p360-root [data-p360-panel="history"] .p360-hc')), true, 'la historia cargó');
    assert.equal(await page.evaluate(() => document.querySelectorAll('.p360-hc-said').length), 0);
    assert.deepEqual(errors, []);
  }
});

test('«Revisar y guardar» abre el borrador; salir sin guardar deja el aviso; «Guardar historia» llama patient_done y quita el aviso', async (t) => {
  if (skipReason) return t.skip(skipReason);
  const { page, errors } = await abrir(t, { onDialog: (d) => d.accept() });
  await ficha(page, PENDING);
  await page.click('.p360-root [data-p360-mila-review]');
  await page.waitForSelector('.p360-root .p360-mila-draft');
  assert.equal((await page.evaluate(banner)).hidden, true, 'con el editor abierto el aviso se esconde');
  assert.match(await page.textContent('.p360-root .p360-mila-draft'), /Consentimiento registrado el 10 dic/);
  assert.deepEqual(await page.evaluate(() => window.__done), [], 'abrir el editor no borra nada');
  // salir sin guardar
  await page.click('.p360-root [data-history-cancel]');
  await page.waitForTimeout(200);
  assert.equal((await page.evaluate(banner)).hidden, false, 'el aviso sigue');
  assert.deepEqual(await page.evaluate(() => window.__done), []);
  assert.deepEqual(await page.evaluate(() => window.__saved), []);
  // abrir otra vez y guardar
  await page.click('.p360-root [data-p360-mila-review]');
  await page.waitForSelector('.p360-root .p360-mila-draft');
  await page.evaluate(() => document.querySelector('.p360-root #p360-history-form').requestSubmit());
  await page.waitForFunction(() => window.__saved.length === 1 || document.querySelector('.p360-root .p360-notice[data-tone="error"]'), null, { timeout: 8000 });
  const err = await page.evaluate(() => (document.querySelector('.p360-root .p360-notice[data-tone="error"]') || {}).textContent || '');
  assert.equal(err, '', 'el guardado no debe fallar: ' + err);
  await page.waitForFunction(() => window.__done.length === 1);
  assert.deepEqual(await page.evaluate(() => window.__done), [{ p_id: IID, p_patient: P3 }]);
  await page.waitForTimeout(300);
  assert.equal((await page.evaluate(banner)).hidden, true, 'sin aviso después de guardar');
  assert.equal(await page.evaluate(() => document.querySelectorAll('.p360-hc-said').length), 0);
  assert.equal(await page.evaluate(() => window.__saved[0].p_document.alerts.length > 0), true, 'la historia guardó lo que dijo la persona');
  assert.deepEqual(errors, []);
});

test('si patient_done falla con otro error después de guardar: historia guardada, aviso discreto y el aviso sigue para descartar', async (t) => {
  if (skipReason) return t.skip(skipReason);
  const { page, errors } = await abrir(t, { onDialog: (d) => d.accept() });
  await ficha(page, PENDING);
  await page.evaluate(() => { window.__failDone = 'otro'; });
  await page.click('.p360-root [data-p360-mila-review]');
  await page.waitForSelector('.p360-root .p360-mila-draft');
  await page.evaluate(() => document.querySelector('.p360-root #p360-history-form').requestSubmit());
  await page.waitForFunction(() => window.__done.length === 1, null, { timeout: 8000 });
  await page.waitForTimeout(400);
  assert.equal(await page.evaluate(() => window.__saved.length), 1);
  const n = await page.evaluate(() => { const x = document.querySelector('.p360-root .p360-notice'); return x ? { tone: x.dataset.tone, text: x.textContent } : null; });
  assert.equal(n.tone, 'info'); assert.match(n.text, /La historia quedó guardada/);
  const b = await page.evaluate(banner);
  assert.equal(b.hidden, false, 'las respuestas siguen: se pueden descartar');
  assert.deepEqual(b.botones, ['Revisar y guardar', 'Descartar respuestas']);
  assert.deepEqual(errors, []);
});

test('si patient_done falla con urgencia sin atender (55000): el aviso explica y no ofrece botones que fallarían', async (t) => {
  if (skipReason) return t.skip(skipReason);
  const { page, errors } = await abrir(t, { onDialog: (d) => d.accept() });
  await ficha(page, PENDING);
  await page.evaluate(() => { window.__failDone = true; });
  await page.click('.p360-root [data-p360-mila-review]');
  await page.waitForSelector('.p360-root .p360-mila-draft');
  await page.evaluate(() => document.querySelector('.p360-root #p360-history-form').requestSubmit());
  await page.waitForFunction(() => window.__done.length === 1, null, { timeout: 8000 });
  await page.waitForTimeout(400);
  assert.equal(await page.evaluate(() => window.__saved.length), 1);
  const b = await page.evaluate(banner);
  assert.equal(b.hidden, false);
  assert.equal(b.text.trim(), 'La historia ya quedó guardada. Las respuestas de MILA se cerrarán cuando se marque la urgencia «Ya la contactamos» en «Urgencias».');
  assert.doesNotMatch(b.text, /sin pasar al expediente/);
  assert.deepEqual(b.botones, []);
  assert.deepEqual(errors, []);
});

test('con cambios sin guardar en la historia, «Revisar y guardar» pide confirmación: cancelar no cambia nada, aceptar abre el borrador', async (t) => {
  if (skipReason) return t.skip(skipReason);
  let accept = false; const seen = [];
  const { page, errors } = await abrir(t, { onDialog: (d) => { seen.push(d.message()); return accept ? d.accept() : d.dismiss(); } });
  await ficha(page, PENDING);
  await page.click('.p360-root [data-p360-tab="history"]');
  await page.click('.p360-root [data-history-edit]');
  await page.waitForSelector('.p360-root #p360-history-form');
  await page.evaluate(() => { const f = document.querySelector('.p360-root #p360-history-form [name="notes"]'); f.value = 'Escrito a mano de prueba'; f.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.click('.p360-root [data-p360-mila-review]');
  await page.waitForTimeout(300);
  assert.equal(seen.length, 1); assert.match(seen[0], /Hay cambios sin guardar en la historia\. Si abres las respuestas de MILA se descartan\. ¿Continuar\?/);
  assert.equal(await page.evaluate(() => !!document.querySelector('.p360-root .p360-mila-draft')), false, 'cancelar no abre el borrador');
  assert.equal(await page.evaluate(() => document.querySelector('.p360-root #p360-history-form [name="notes"]').value), 'Escrito a mano de prueba', 'el texto escrito sigue');
  accept = true;
  await page.click('.p360-root [data-p360-mila-review]');
  await page.waitForSelector('.p360-root .p360-mila-draft');
  assert.equal(seen.length, 2);
  assert.deepEqual(await page.evaluate(() => window.__saved), []);
  assert.deepEqual(errors, []);
});

test('«Descartar respuestas» pide confirmación; con «Cancelar» no llama nada; con «Aceptar» llama patient_done y quita el aviso', async (t) => {
  if (skipReason) return t.skip(skipReason);
  let accept = false; const seen = [];
  const { page, errors } = await abrir(t, { onDialog: (d) => { seen.push(d.message()); return accept ? d.accept() : d.dismiss(); } });
  await ficha(page, PENDING);
  await page.click('.p360-root [data-p360-mila-discard]'); await page.waitForTimeout(300);
  assert.equal(seen.length, 1); assert.match(seen[0], /¿Descartar las respuestas de MILA\?/);
  assert.deepEqual(await page.evaluate(() => window.__done), [], 'cancelar no borra');
  assert.equal((await page.evaluate(banner)).hidden, false);
  accept = true;
  await page.click('.p360-root [data-p360-mila-discard]');
  await page.waitForFunction(() => window.__done.length === 1);
  assert.deepEqual(await page.evaluate(() => window.__done), [{ p_id: IID, p_patient: P3 }]);
  await page.waitForTimeout(300);
  assert.equal((await page.evaluate(banner)).hidden, true);
  assert.deepEqual(await page.evaluate(() => window.__saved), [], 'descartar no agrega nada al expediente');
  assert.deepEqual(errors, []);
});

test('sin permiso para descartar (can_discard false): solo «Revisar y guardar»', async (t) => {
  if (skipReason) return t.skip(skipReason);
  const { page } = await abrir(t);
  await ficha(page, { ...PENDING, can_discard: false });
  assert.deepEqual((await page.evaluate(banner)).botones, ['Revisar y guardar']);
});
