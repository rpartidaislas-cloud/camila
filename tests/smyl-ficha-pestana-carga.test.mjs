// Ficha del paciente: si se cambia de pestaña (o MILA abre la Historia) ANTES de que la ficha termine de cargar, al terminar
// la carga se veían todas las secciones juntas (Resumen + Historia + Consulta + Tratamiento) y el borrador de MILA se perdía.
// Reporte: «al confirmar con MILA lo que respondió el paciente, aparecen las tres secciones en una sola».
// Usa la app real (app.html) con el doble de Supabase de tests/qa/fake-supabase-agenda.js y respuestas con retraso.
// SMYL_MUTATE=solo_resumen (la carga solo reaplica la pestaña Resumen) | sin_listo (MILA aplica antes de que cargue la ficha)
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
let p360 = fs.readFileSync(path.join(root, 'smyl-patient-360.js'), 'utf8');
const mutate = (from, to) => { assert.ok(p360.includes(from), 'mutación no aplicable: ' + from); p360 = p360.split(from).join(to); };
if (MUTATE === 'solo_resumen') mutate("showSection(s,s.tab==='overview'?(arrivedToday(s)?'visits':'overview'):s.tab);", "if(s.tab==='overview')showSection(s,arrivedToday(s)?'visits':'overview');");
else if (MUTATE === 'sin_listo') mutate("current(s)&&s.loadState==='ready'&&", 'current(s)&&'), mutate("!current(s)||s.loadState!=='ready'||", '!current(s)||');
else if (MUTATE) assert.fail('mutación desconocida: ' + MUTATE);

// Doble de Supabase: el de los humos, con cada consulta retrasada `window.__delay` ms (red lenta).
let fake = fs.readFileSync(path.join(root, 'tests', 'qa', 'fake-supabase-agenda.js'), 'utf8');
const RESOLVE = 'return Promise.resolve(out).then(res,rej);';
assert.ok(fake.includes(RESOLVE), 'el doble de Supabase cambió: falta el punto para el retraso');
fake = fake.split(RESOLVE).join('return new Promise(r=>setTimeout(r,window.__delay||0)).then(()=>out).then(res,rej);');
assert.ok(fake.includes('window.__db=db;'));
fake = fake.replace('window.__db=db;', "db.smyl_patient_histories=[];db.smyl_clinical_notes=[];db.smyl_patient_files=[];window.__db=db;");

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
async function abrir(t) {
  const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1400, height: 900 } });
  t.after(() => ctx.close());
  const page = await ctx.newPage(); page.setDefaultTimeout(10000);
  const errors = []; page.on('pageerror', (e) => errors.push(e.message)); page.on('dialog', (d) => d.dismiss());
  await page.route('**/*', (r) => {
    const u = r.request().url();
    if (u.includes('@supabase/supabase-js') || u.includes('/vendor/supabase-js-')) return r.fulfill({ status: 200, contentType: 'text/javascript', body: fake });
    return u.startsWith(base) ? r.continue() : r.abort();
  });
  await page.goto(base + '/app.html', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => typeof window.verPaciente === 'function' && window.tenantId);
  await page.waitForTimeout(1500);
  return { page, errors };
}
// Paneles visibles de la ficha y pestaña marcada.
const estado = () => {
  const r = document.querySelector('.p360-root'); if (!r) return null;
  return {
    visibles: Array.from(r.querySelectorAll(':scope > [data-p360-panel]')).filter((p) => !p.hidden && p.getClientRects().length).map((p) => p.dataset.p360Panel),
    pestana: (r.querySelector('[data-p360-tab][aria-selected="true"]') || {}).dataset?.p360Tab || '',
    borrador: !!r.querySelector('.p360-mila-draft'),
  };
};

test('cambiar a «Historia clínica» mientras la ficha carga: al terminar solo se ve la Historia', async (t) => {
  if (skipReason) return t.skip(skipReason);
  const { page, errors } = await abrir(t);
  await page.evaluate((pid) => { window.__delay = 300; window.verPaciente(pid); }, P3);
  await page.waitForSelector('.p360-root [data-p360-tab="history"]');
  await page.click('.p360-root [data-p360-tab="history"]');
  await page.waitForFunction(() => window.SmylPatient360 && document.querySelector('.p360-root [data-p360-panel="notes"] .nt-live, .p360-root [data-p360-panel="history"] .p360-hc'), null, { timeout: 15000 });
  await page.waitForTimeout(2500);
  const s = await page.evaluate(estado);
  assert.equal(s.pestana, 'history', JSON.stringify(s));
  assert.deepEqual(s.visibles, ['history', 'notelist'], 'solo Historia y sus notas: ' + JSON.stringify(s));
  assert.deepEqual(errors, []);
});

test('MILA «Revisar y validar» espera a que la ficha cargue y el borrador no se pierde ni se juntan las secciones', async (t) => {
  if (skipReason) return t.skip(skipReason);
  const { page, errors } = await abrir(t);
  const r = await page.evaluate(async (pid) => {
    const T = window.tenantId; window.__delay = 300; window.verPaciente(pid);
    let antesDeCargar = null, tries = 0;
    // Mismo sondeo que smyl-interview-intake.js (openPatient): aplica en cuanto la ficha dice que está disponible.
    const applied = await new Promise((res) => { (function tick() {
      const api = window.SmylPatientHistoryMila;
      if (api && antesDeCargar === null && document.querySelector('.p360-root')) antesDeCargar = api.available(T, pid);
      if (api && api.available(T, pid)) return res(api.apply(T, pid, { document: { alerts: ['Dato de prueba'] } }, { interviewId: 'iv-prueba' }));
      if (tries++ < 200) setTimeout(tick, 50); else res(false);
    })(); });
    return { applied, antesDeCargar };
  }, P3);
  assert.equal(r.applied, true, 'el borrador debe aplicarse cuando la ficha cargue');
  await page.waitForTimeout(2500);
  const s = await page.evaluate(estado);
  assert.equal(s.pestana, 'history', JSON.stringify(s));
  assert.deepEqual(s.visibles, ['history', 'notelist'], 'solo Historia y sus notas: ' + JSON.stringify(s));
  assert.equal(s.borrador, true, 'el borrador de MILA sigue en pantalla después de la carga');
  assert.equal(r.antesDeCargar, false, 'mientras la ficha carga, MILA no puede aplicar (la historia aún no llegó)');
  assert.deepEqual(errors, []);
});
