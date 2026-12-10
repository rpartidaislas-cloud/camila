// «Antes» · «Imágenes de esta zona»: lectura de radiografías, fotos y hallazgos confirmados de las piezas de la consulta (solo lectura, sin IA).
// Pantalla real (smyl-protocol-checklist.js) en jsdom con datos sintéticos y un doble de sb.rpc. jsdom se busca en el proyecto o en SMYL_JSDOM_DIR.
// SMYL_MUTATE=<nombre> rompe el código en memoria; la prueba debe caer. Mutaciones: sin_acceso_vacio | innerHTML | respuesta_vieja | sin_piezas
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const require = createRequire(import.meta.url);
let JSDOM = null;
try { ({ JSDOM } = require(require.resolve('jsdom', { paths: [...(process.env.SMYL_JSDOM_DIR ? [resolve(process.env.SMYL_JSDOM_DIR)] : []), resolve('.')] }))); } catch { /* sin jsdom */ }
const skip = JSDOM ? false : 'Define SMYL_JSDOM_DIR (carpeta con node_modules/jsdom) para ejecutar la pantalla.';
const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const tick = () => new Promise((r) => setImmediate(r));
const plain = (x) => JSON.parse(JSON.stringify(x)); // los arreglos de jsdom son de otro «realm»
const settle = async () => { for (let i = 0; i < 6; i++) await tick(); };

const MUTATE = process.env.SMYL_MUTATE || '';
let source = read('smyl-protocol-checklist.js');
const mutate = (from, to) => { assert.ok(source.includes(from), 'mutación no aplicable: ' + from); source = source.replace(from, to); };
const MUTATIONS = {
  sin_acceso_vacio: () => mutate("? 'missing' : isNoAccess(e) ? 'noaccess' : 'error'", "? 'missing' : isNoAccess(e) ? 'empty' : 'error'"),
  innerHTML: () => mutate("li.append(el('b', null, ty), el('span', null, [fe, pz, str(x.label)].filter(Boolean).join(' · ')));", "li.append(el('b', null, ty)); var sp = el('span'); sp.innerHTML = [fe, pz, str(x.label)].filter(Boolean).join(' · '); li.append(sp);"),
  respuesta_vieja: () => mutate('if (disposed || my !== img.token) return;\n        var ok', 'if (disposed) return;\n        var ok'),
  sin_piezas: () => mutate("p_teeth: t }", "p_teeth: [] }")
};
if (MUTATE) { assert.ok(MUTATIONS[MUTATE], 'mutación desconocida: ' + MUTATE); MUTATIONS[MUTATE](); }

const ESTUDIOS = {
  teeth: ['36'], truncated: false,
  studies: [
    { source: 'radiograph', id: 'r1', type: 'periapical', date: '2026-11-03', teeth: ['36'], label: 'Periapical 36' },
    { source: 'radiograph', id: 'r2', type: 'bitewing', date: '2026-05-20', teeth: ['36', '37'], label: 'Aleta derecha' },
    { source: 'photo', id: 'f1', type: 'photo', date: '2026-10-01', teeth: ['36'], label: 'Foto intraoral' }
  ],
  findings: [
    { source: 'radiograph', tooth: '36', surface: 'O', text: 'Caries oclusal', date: '2026-11-03', study_id: 'r1' },
    { source: 'photo', tooth: '36', surface: '', text: 'Fractura de cúspide', date: '2026-10-01', study_id: 'f1' },
    { source: 'odontogram', tooth: '36', surface: 'D', text: 'Restauración previa', date: '2026-01-10', study_id: null }
  ]
};

// opts.reply(args) devuelve {data}|{error} o una promesa; opts.host pasa onOpenEvidence/onAddEvidence.
async function abrir(t, { tooth = '36', reply, host = true, saved = false } = {}) {
  const dom = new JSDOM('<!doctype html><body><div id="host"></div></body>', { url: 'https://example.test/', runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window; t.after(() => w.close());
  for (const f of ['smyl-procedure-safety.js', 'smyl-tooth-map.js', 'smyl-consulta-plantillas.js']) w.eval(read(f));
  w.eval(source);
  const calls = [], hostCalls = [];
  const chain = () => { const r = { select: () => r, eq: () => r, order: () => r, limit: () => r, then: (ok) => Promise.resolve({ data: [], error: null }).then(ok) }; return r; };
  w.sb = {
    rpc: (name, args) => { calls.push([name, args]); if (name === 'smyl_consulta_tooth_evidence') return Promise.resolve(reply ? reply(args, calls.length) : { data: ESTUDIOS }); return Promise.resolve({ data: null, error: null }); },
    from: () => chain(), auth: { getSession: () => Promise.resolve({ data: { session: null } }) }
  };
  const C = w.SmylProtocolChecklist, st = C.blank();
  st.service = { items: [{ id: 's1', name: 'Resina' }], seeded: true, proposed: false, kit: {} };
  st.site.tooth = tooth;
  if (saved) st.materials.noteSaved = true;
  const ctx = { patient: 'p-demo', tenant: 't-demo', state: st, patientLine: () => ({ name: 'Paciente de prueba', birth: '1990-01-15', when: '10:30 a. m.' }) };
  if (host) { ctx.onOpenEvidence = (o) => hostCalls.push(['open', o]); ctx.onAddEvidence = (o) => hostCalls.push(['add', o]); }
  const api = C.mount(w.document.getElementById('host'), ctx);
  await settle();
  const q = (s) => w.document.querySelector(s);
  const evid = () => calls.filter((c) => c[0] === 'smyl_consulta_tooth_evidence');
  return { w, api, st, q, calls, evid, hostCalls };
}
const msg = (q) => { const e = q('.nt-img-msg'); return e && !e.hidden ? e.textContent : null; };

test('la prueba carga la fuente real (las mutaciones son aplicables)', () => { assert.ok(source.includes('nt-img-toggle')); });

test('envía las piezas del sitio, resume y lista con textos legibles; vive entre Seguridad y Esterilización', { skip }, async (t) => {
  const { q, evid, w } = await abrir(t);
  assert.equal(evid().length, 1, 'una sola lectura');
  assert.deepEqual(plain(evid()[0][1]), { p_patient_id: 'p-demo', p_teeth: ['36'] });
  const sec = q('.nt-img'); assert.equal(sec.hidden, false);
  assert.equal(sec.previousElementSibling.classList.contains('nt-safety'), true); assert.equal(sec.nextElementSibling.classList.contains('nt-sterile-w'), true);
  assert.equal(q('.nt-img h4').textContent, 'Imágenes de esta zona');
  const tg = q('.nt-img-toggle');
  assert.equal(tg.textContent, 'Pieza 36 · 2 radiografías · 1 foto · 3 hallazgos confirmados');
  assert.equal(tg.getAttribute('aria-expanded'), 'false'); assert.equal(q('.nt-img-body').hidden, true);
  tg.click(); assert.equal(tg.getAttribute('aria-expanded'), 'true'); assert.equal(q('.nt-img-body').hidden, false);
  const items = [...w.document.querySelectorAll('.nt-img-i')].map((x) => x.textContent);
  assert.equal(items.length, 6);
  assert.match(items[0], /^Periapical/); assert.match(items[0], /3 nov 2026/); assert.match(items[0], /Pieza/);
  assert.match(items[1], /^Bitewing/); assert.match(items[2], /^Foto/);
  assert.match(items[3], /^Pieza 36 · OCaries oclusal.*Radiografía$/); assert.match(items[4], /Foto$/); assert.match(items[5], /Odontograma$/);
  assert.equal(q('.nt-img-more'), null, 'sin truncar no hay aviso');
});

test('singulares y plurales: una radiografía, sin fotos ni hallazgos', { skip }, async (t) => {
  const { q } = await abrir(t, { reply: () => ({ data: { teeth: ['36'], truncated: false, studies: [ESTUDIOS.studies[0]], findings: [] } }) });
  assert.equal(q('.nt-img-toggle').textContent, 'Pieza 36 · 1 radiografía');
});

test('el texto del servidor entra como texto: una etiqueta con <img onerror> no crea elementos', { skip }, async (t) => {
  const mal = { teeth: ['36'], truncated: false, studies: [{ source: 'photo', id: 'x', type: 'photo', date: '2026-10-01', teeth: ['36'], label: '<img src=x onerror="window.__xss=1">' }],
    findings: [{ source: 'radiograph', tooth: '36', surface: 'O', text: '<img src=x onerror="window.__xss=1">', date: '2026-10-01', study_id: 'x' }] };
  const { q, w } = await abrir(t, { reply: () => ({ data: mal }) });
  q('.nt-img-toggle').click();
  assert.equal(w.document.querySelectorAll('.nt-img img').length, 0);
  assert.match(q('.nt-img-body').textContent, /<img src=x onerror=/);
  assert.equal(w.__xss, undefined);
});

test('42501 dice «Sin acceso», nunca vacío', { skip }, async (t) => {
  const { q } = await abrir(t, { reply: () => ({ error: { code: '42501', message: 'permission denied' } }) });
  assert.equal(msg(q), 'Sin acceso'); assert.equal(q('.nt-img').hidden, false);
  assert.notEqual(msg(q), null); assert.equal(q('.nt-img-toggle').hidden, true);
  assert.doesNotMatch(q('.nt-img').textContent, /Sin radiografías/);
});

test('función inexistente (PGRST202 o «Could not find the function»): el bloque se oculta', { skip }, async (t) => {
  for (const error of [{ code: 'PGRST202', message: 'x' }, { message: 'Could not find the function public.smyl_consulta_tooth_evidence' }]) {
    const { q } = await abrir(t, { reply: () => ({ error }) });
    assert.equal(q('.nt-img').hidden, true);
  }
});

test('otro error: mensaje y «Reintentar» que vuelve a leer', { skip }, async (t) => {
  let n = 0;
  const { q, evid, w } = await abrir(t, { reply: () => (++n === 1 ? { error: { code: '500', message: 'boom' } } : { data: ESTUDIOS }) });
  assert.equal(msg(q), 'No se pudieron leer las imágenes.');
  const r = q('.nt-img-retry'); assert.equal(r.hidden, false); assert.equal(r.textContent, 'Reintentar');
  r.click(); await settle();
  assert.equal(evid().length, 2); assert.equal(q('.nt-img-retry').hidden, true);
  assert.match(q('.nt-img-toggle').textContent, /^Pieza 36/);
});

test('vacío: dice que no hay radiografías ni fotos de la pieza o de la boca', { skip }, async (t) => {
  const vacio = { data: { teeth: [], studies: [], findings: [], truncated: false } };
  const a = await abrir(t, { reply: () => vacio });
  assert.equal(msg(a.q), 'Sin radiografías ni fotos de la pieza 36 todavía.');
  const b = await abrir(t, { tooth: '', reply: () => vacio });
  assert.equal(msg(b.q), 'Sin radiografías ni fotos de la boca todavía.');
  assert.deepEqual(plain(b.evid()[0][1].p_teeth), [], 'sin pieza: boca completa');
});

test('«Buscando imágenes…» mientras llega la respuesta', { skip }, async (t) => {
  let done; const lenta = new Promise((r) => { done = r; });
  const { q } = await abrir(t, { reply: () => lenta });
  assert.equal(msg(q), 'Buscando imágenes…');
  done({ data: ESTUDIOS }); await settle();
  assert.equal(msg(q), null);
});

test('truncado: avisa que se muestran los más recientes', { skip }, async (t) => {
  const { q } = await abrir(t, { reply: () => ({ data: Object.assign({}, ESTUDIOS, { truncated: true }) }) });
  q('.nt-img-toggle').click();
  assert.equal(q('.nt-img-more').textContent, 'Se muestran los más recientes.');
});

test('cambiar la pieza recarga; repintar con la misma pieza no; una respuesta vieja no pisa la nueva', { skip }, async (t) => {
  const pend = {};
  const { q, api, evid } = await abrir(t, { reply: (a) => new Promise((r) => { pend[a.p_teeth.join(',')] = r; }) });
  assert.equal(evid().length, 1);
  api.state().site.tooth = '46'; q('.nt-sterile input[type=checkbox]').click(); await settle();
  assert.equal(evid().length, 2); assert.deepEqual(plain(evid()[1][1].p_teeth), ['46']);
  q('.nt-sterile input[type=checkbox]').click(); await settle();
  assert.equal(evid().length, 2, 'misma pieza: no recarga');
  pend['46']({ data: { teeth: ['46'], truncated: false, studies: [{ source: 'radiograph', id: 'n', type: 'periapical', date: '2026-11-03', teeth: ['46'], label: 'Nueva' }], findings: [] } }); await settle();
  pend['36']({ data: ESTUDIOS }); await settle();
  assert.equal(q('.nt-img-toggle').textContent, 'Pieza 46 · 1 radiografía', 'la respuesta vieja de la 36 no pisa la de la 46');
});

test('sin pieza en el sitio se usan las piezas del plan de la cita', { skip }, async (t) => {
  const { api, evid } = await abrir(t, { tooth: '' });
  assert.deepEqual(plain(evid()[0][1].p_teeth), [], 'sin plan: boca completa');
  void api;
});

test('botones: «Ver todas» y «Agregar» llaman al anfitrión con {teeth}; sin anfitrión no aparecen; firmada solo bloquea «Agregar»', { skip }, async (t) => {
  const a = await abrir(t);
  assert.equal(a.q('.nt-img-all').textContent, 'Ver todas'); assert.equal(a.q('.nt-img-add').textContent, 'Agregar radiografía o foto');
  a.q('.nt-img-all').click(); a.q('.nt-img-add').click();
  assert.deepEqual(plain(a.hostCalls), [['open', { teeth: ['36'] }], ['add', { teeth: ['36'] }]]);
  const b = await abrir(t, { host: false });
  assert.equal(b.q('.nt-img-all').hidden, true); assert.equal(b.q('.nt-img-add').hidden, true); assert.equal(b.q('.nt-img-act').hidden, true);
  assert.equal(b.q('.nt-img-toggle').hidden, false, 'sin botones igual se lee');
  const c = await abrir(t, { saved: true });
  assert.equal(c.q('.nt-img-toggle').hidden, false, 'congelada: se puede leer');
  assert.equal(c.q('.nt-img-all').disabled, false); assert.equal(c.q('.nt-img-add').disabled, true);
  c.q('.nt-img-add').click(); assert.deepEqual(c.hostCalls, []);
});

test('versiones: app.html y sw.js cargan lo nuevo y mobile/www es idéntico', () => {
  for (const f of ['smyl-protocol-checklist.js', 'smyl-protocol-checklist.css', 'smyl-patient-360.js', 'smyl-consultorio.js', 'app.html', 'sw.js']) assert.equal(read('mobile/www/' + f), read(f), f);
  assert.match(read('sw.js'), /imagenes-zona-v1(?:-[a-z0-9]+)*'/);
  for (const h of ['smyl-patient-360.js', 'smyl-consultorio.js']) assert.match(read(h), /onOpenEvidence/);
});
