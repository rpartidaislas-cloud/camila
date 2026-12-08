import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
let JSDOM, VirtualConsole;
try { ({ JSDOM, VirtualConsole } = createRequire(import.meta.url)('jsdom')); }
catch (_) {
  try {
    const loader = createRequire(path.join(process.env.SMYL_JSDOM_DIR || path.resolve(root, '../../.tmp/assistant-ui-tools'), 'loader.cjs'));
    ({ JSDOM, VirtualConsole } = loader('jsdom'));
  } catch (error) { if (process.env.SMYL_REQUIRE_DOM === '1') throw error; }
}
const enabled = { skip: !JSDOM };
const read = name => readFileSync(path.join(root, name), 'utf8');
const clone = value => JSON.parse(JSON.stringify(value));
const clinic = '11111111-1111-4111-8111-111111111111';
const actor = '22222222-2222-4222-8222-222222222222';

async function until(check) {
  for (let i = 0; i < 50; i++) {
    if (check()) return;
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  throw new Error('The workspace did not reach the expected DOM state.');
}

function visible(w, element) {
  if (!element) return false;
  for (let parent = element; parent && parent.nodeType === 1; parent = parent.parentElement) {
    if (parent.hidden || w.getComputedStyle(parent).display === 'none') return false;
    if (parent.tagName === 'DETAILS' && !parent.open && !parent.querySelector('summary')?.contains(element)) return false;
  }
  return true;
}

async function setup(t, owner = true, tab = 'assistant', options = {}) {
  const errors = [], calls = [];
  const virtual = new VirtualConsole();
  virtual.on('jsdomError', error => { if (error.type === 'unhandled-exception') errors.push(error); });
  const html = read('tests/fixtures/smyl-settings-channels-v2-preview.html').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');
  const dom = new JSDOM(html, { url: `https://smyl.example/app.html?ir=conexiones&tab=${tab}`, runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: virtual });
  const w = dom.window, d = w.document;
  t.after(() => w.close());
  w.SUPA_URL = 'https://api.example.invalid'; w.SUPA_KEY = 'test-only'; w.TITULOS = {};
  w.tenantId = clinic; w.miUsuario = { id: owner ? clinic : actor }; w.miRolEquipo = owner ? 'dueño' : 'equipo';
  w.confirm = () => true;
  w.matchMedia = query => ({ matches: Boolean(options.narrow && query === '(max-width: 1000px)'), media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  w.HTMLElement.prototype.scrollIntoView = function () {};
  w.HTMLMediaElement.prototype.pause = function () {};
  w.HTMLMediaElement.prototype.load = function () {};
  w.ir = route => { d.querySelectorAll('.pantalla').forEach(el => el.classList.toggle('activa', el.id === 'p-' + route)); return true; };
  const training = { schema_version: 2, assistant: { name: 'Asistente de prueba', tone: 'profesional', welcome_message: 'Hola, soy un asistente virtual de prueba.' },
    clinic: { description: 'Clínica sintética para comprobar la interfaz.', location: 'Centro de prueba', hours: 'Horario de prueba', specialties: '', contact_channels: '', access_info: '', minor_policy: '', languages: 'Español' },
    services: [{ id: 'service-demo', name: 'Valoración', description: 'Revisión profesional.', pricing_note: 'Requiere valoración.' }],
    faq: options.faq || [{ id: 'faq-demo', question: '¿Cómo consulto?', answer: 'El equipo te orienta.' }],
    attention: { objective: 'Orientar', appointment_policy: 'El equipo confirma.', pricing_policy: 'Referencia sujeta a valoración.', intake_questions: 'Nombre', handoff_rules: 'Hablar con una persona.' }, operations: {}, autonomy_level: 1 };
  let draft = clone(training), revision = 1;
  const response = value => ({ ok: true, status: 200, json: async () => clone(value) });
  w.fetch = async (url, options = {}) => {
    const u = String(url), body = options.body ? JSON.parse(options.body) : {};
    calls.push({ url: u, method: options.method || 'GET', body });
    if (u.includes('/lana-connection')) return response({ connected: true, estado: 'conectada', can_manage: owner, fingerprint: 'TEST', last_verified_at: '2026-12-06T12:00:00Z' });
    if (u.includes('/lana-channels')) return response({ ok: true, can_manage: owner, channels: [{ channel: 'whatsapp', connected: true, display_name: 'Cuenta de prueba' }] });
    if (u.includes('/lana-training')) {
      if (u.includes('action=versions')) return response({ versions: [{ version: 1, published_at: '2026-12-06T12:00:00Z', content_hash: 'test-hash' }] });
      if (body.action === 'draft') { draft = clone(body.training); revision++; return response({ draft, draft_revision: revision }); }
      if (body.action === 'validate') return response({ valid: true, errors: [], warnings: [], score: { percent: 100 } });
      if (body.action === 'preview') return response({ reply: 'Respuesta sintética.', config_version: revision, requires_human: false });
      return response({ draft, draft_revision: revision, published: training, published_version: 1, can_manage: owner });
    }
    return { ok: false, status: 404, json: async () => ({ error: 'Unmocked route' }) };
  };
  const rows = table => ({
    smyl_branches: options.longCatalog ? Array.from({ length: 4 }, (_, i) => ({ id: 'branch-' + i, name: 'Clínica ' + i, address_line: 'Dirección de ejemplo', active: true })) : [{ id: 'branch-demo', name: 'Sucursal de prueba', is_default: true, address_line: 'Dirección de prueba', city: 'Ciudad', state: 'Estado', phone: '0000000000', active: true }],
    smyl_clinic_hours: [{ branch_id: 'branch-demo', weekday: 1, starts_at: '09:00', ends_at: '18:00', active: true }],
    smyl_services: options.longCatalog ? Array.from({ length: 8 }, (_, i) => ({ id: 'service-' + i, name: 'Servicio ' + i, active: true })) : [{ id: 'service-demo', name: 'Valoración', category: 'General', duration_minutes: 30, reference_price: null, active: true }],
    smyl_media_rules: [],
  }[table] || []);
  const query = table => {
    const q = { then(yes, no) { return Promise.resolve({ data: rows(table), error: null }).then(yes, no); } };
    for (const name of ['select', 'eq', 'order', 'limit', 'not', 'in', 'or', 'gt', 'neq']) q[name] = () => q;
    q.maybeSingle = () => Promise.resolve({ data: table === 'camila_tenants' ? { nombre: 'Clínica de prueba', config: {} } : null, error: null });
    return q;
  };
  w.sb = { auth: { getSession: async () => ({ data: { session: { access_token: 'synthetic-session' } } }), getUser: async () => ({ data: { user: { id: owner ? clinic : actor } } }) },
    from: query, rpc: async (name, params) => { calls.push({ rpc: name, params }); return { data: [] }; },
    functions: { invoke: async () => ({ data: { templates: [] } }) }, storage: { from: () => ({
      list: async () => { calls.push({ storage: 'list' }); return { data: [{ name: '33333333-3333-4333-8333-333333333333~ejemplo.mp4', metadata: { mimetype: 'video/mp4', size: 1024 } }] }; },
      createSignedUrl: async asset => { calls.push({ storage: 'sign', asset }); return { data: { signedUrl: 'https://media.example.invalid/preview' } }; },
    }) } };
  for (const file of ['smyl-connections.css', 'smyl-navigation.css', 'smyl-media-replies.css']) {
    const style = d.createElement('style'); style.textContent = read(file); d.head.append(style);
  }
  for (const file of ['smyl-media-context.js', 'smyl-connections.js', 'smyl-media-replies.js', 'smyl-navigation.js']) w.eval(read(file));
  await until(() => w.SmylConnectionsWorkspace && d.querySelector('.assistant-workspace'));
  w.SmylConnectionsWorkspace.open(tab);
  await until(() => d.querySelector('[data-training-version]')?.textContent.includes('Versión 1'));
  assert.equal(errors.length, 0, errors.map(error => error.message).join('\n'));
  return { w, d, calls, errors };
}

test('the actual connections/navigation/media modules mount five assistant areas without initialization errors', enabled, async t => {
  const { w, d, errors } = await setup(t);
  assert.equal(d.querySelectorAll('.assistant-section-tabs [role="tab"]').length, 5);
  assert.equal(d.querySelector('.assistant-workspace').dataset.assistantSection, 'information');
  assert.equal(d.querySelector('[name="assistant_name"]').value, 'Asistente de prueba');
  assert.equal(d.querySelectorAll('.connections-preview').length, 1);
  assert.equal(d.querySelector('#lana-training-title').textContent, 'SMYL Asistente');
  assert.equal(visible(w, d.querySelector('.connections-hero')), false);
  assert.equal(d.querySelector('.connections-training-bar'), null);
  for (const selector of ['[data-assistant-ia]', '[data-assistant-channels]', '[data-assistant-level]', '[data-training-score]']) assert.equal(d.querySelector(selector), null, selector);
  assert.equal(errors.length, 0);
});

test('imports stay in a collapsed Information disclosure and the existing AI slot is only visible in Behavior', enabled, async t => {
  const { w, d } = await setup(t);
  const imports = d.querySelector('details[data-assistant-import]'), slot = d.querySelector('[data-ia-interruptor-slot]'), form = d.querySelector('[data-lana-training-form]');
  assert.ok(imports, 'clinic import has a native disclosure');
  assert.equal(imports.open, false);
  for (const selector of ['[data-autofill]', '[data-autofill-redo]']) {
    const button = imports.querySelector(selector);
    assert.ok(button, selector); assert.equal(button.type, 'button', 'import never submits the training form');
    assert.equal(visible(w, button), false);
  }
  assert.equal(d.querySelectorAll('[data-ia-interruptor-slot]').length, 1);
  assert.equal(form.contains(slot), false, 'AI administration does not nest inside the training form');
  assert.equal(visible(w, slot), false);
  imports.open = true;
  assert.equal(visible(w, imports.querySelector('[data-autofill]')), true);
  d.querySelector('#assistant-tab-behavior').click();
  assert.equal(visible(w, imports), false);
  assert.equal(visible(w, slot), true);
  d.querySelector('#assistant-tab-materials').click();
  assert.equal(visible(w, slot), false);
});

test('information keeps identity, clinic and catalog available while the other areas retain their own fields', enabled, async t => {
  const { w, d } = await setup(t);
  const section = step => d.querySelector(`fieldset[data-train-step="${step}"]`);
  for (const step of [1, 2, 3]) assert.notEqual(w.getComputedStyle(section(step)).display, 'none', `information section ${step}`);
  assert.equal(w.getComputedStyle(section(4)).display, 'none');
  d.querySelector('#assistant-tab-answers').click();
  assert.notEqual(w.getComputedStyle(section(4)).display, 'none');
  for (const step of [1, 2, 3, 5]) assert.equal(w.getComputedStyle(section(step)).display, 'none', `answers must not show section ${step}`);
  d.querySelector('#assistant-tab-behavior').click();
  assert.notEqual(w.getComputedStyle(section(5)).display, 'none');
});

test('area switching preserves edits and the library uses its private storage without sending messages', enabled, async t => {
  const { w, d, calls } = await setup(t);
  const name = d.querySelector('[name="assistant_name"]');
  name.value = 'Edición pendiente'; name.dispatchEvent(new w.Event('input', { bubbles: true }));
  for (const area of ['answers', 'materials', 'behavior', 'information']) {
    d.querySelector(`[data-assistant-section="${area}"]`).click();
    assert.equal(d.querySelector('.assistant-workspace').dataset.assistantSection, area);
    if (area === 'materials') await until(() => d.querySelector('.assistant-library-item'));
  }
  assert.equal(name.value, 'Edición pendiente');
  assert.equal(d.querySelector('[data-assistant-materials]').hidden, true);
  assert.ok(calls.some(call => call.storage === 'list'));
  assert.ok(!calls.some(call => call.body?.action === 'send' || call.body?.action === 'publish'));
});

test('private simulator uses the last patient topic, signs only matching media, and resets on channel change', enabled, async t => {
  const { w, d, calls } = await setup(t, true, 'lab');
  const form = d.querySelector('[data-lana-preview-form]');
  const chat = d.querySelector('[data-lana-preview-chat]');
  const channel = d.querySelector('[data-preview-channel]');
  const queries = [];
  const predictions = [];
  w.sb.rpc = async (name, params) => {
    if (name === 'smyl_preview_auto_media') {
      predictions.push(params);
      return { data: { status: 'match', rule_id: 'file-1' } };
    }
    assert.equal(name, 'smyl_suggest_media_reply');
    queries.push(params);
    if (!params.p_message.includes('carillas') || !params.p_message.includes('video')) return { data: [] };
    return { data: ['foto.jpg', 'clip.mp4', 'audio.mp3', 'otra.mp4'].map((file, i) => ({
      id: 'file-' + i, title: 'Ejemplo ' + i, reply_text: 'Texto aprobado', asset: (i === 3 ? actor : clinic) + '/' + file,
    })) };
  };
  async function send(message) {
    form.elements.message.value = message;
    form.dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
    await until(() => !d.querySelector('[data-send-lana-preview]').disabled);
  }
  await send('Me interesan las carillas');
  await send('¿Tienes un video?');
  assert.equal(queries[1].p_message, 'Me interesan las carillas\n¿Tienes un video?');
  assert.equal(chat.querySelectorAll('video').length, 1);
  assert.equal(predictions.length, 1);
  assert.equal(predictions[0].p_message, queries[1].p_message);
  assert.equal(predictions[0].p_channel, queries[1].p_channel);
  assert.match(chat.textContent, /Envío automático previsto/);
  assert.match(chat.textContent, /mensaje anterior del paciente/);
  assert.deepEqual(calls.filter(call => call.storage === 'sign').map(call => call.asset), [clinic + '/clip.mp4']);
  const preview = calls.filter(call => call.body?.action === 'preview').at(-1).body;
  assert.equal(preview.message, '¿Tienes un video?');
  assert.deepEqual(Object.keys(preview.history[0]).sort(), ['content', 'role']);
  channel.value = 'instagram'; channel.dispatchEvent(new w.Event('change', { bubbles: true }));
  await send('¿Tienes un video?');
  assert.equal(queries[2].p_message, '¿Tienes un video?');
  assert.equal(queries[2].p_channel, 'instagram');
  assert.equal(chat.querySelectorAll('video').length, 0);
  assert.equal(calls.some(call => ['send', 'publish', 'activate'].includes(call.body?.action)), false);
});

test('the legacy lab route opens the same preview inside the assistant and updates its deep link', enabled, async t => {
  const { w, d } = await setup(t);
  const original = d.querySelector('.connections-preview');
  w.SmylConnectionsWorkspace.open('lab');
  assert.equal(d.querySelector('.connections-shell').dataset.connectionsActive, 'assistant');
  assert.equal(d.querySelector('.assistant-workspace').dataset.assistantSection, 'test');
  assert.equal(d.querySelector('[data-assistant-test]').hidden, false);
  assert.equal(original.parentElement, d.querySelector('[data-assistant-test]'));
  assert.equal(d.querySelectorAll('.connections-preview').length, 1);
  const url = new URL(w.location.href);
  assert.equal(url.searchParams.get('tab'), 'assistant');
  assert.equal(url.searchParams.get('assistant'), 'test');
});

test('an initial legacy lab deep link opens the visible assistant test panel', enabled, async t => {
  const { d } = await setup(t, true, 'lab');
  assert.equal(d.querySelector('.assistant-workspace').dataset.assistantSection, 'test');
  assert.equal(d.querySelector('[data-assistant-test]').hidden, false);
  assert.ok(d.querySelector('[data-assistant-test]').contains(d.querySelector('.connections-preview')));
});

test('review makes validation/publication available and assistant tabs support arrow navigation', enabled, async t => {
  const { w, d } = await setup(t);
  const meta = d.querySelector('[data-assistant-review-meta]');
  assert.ok(meta, 'review retains draft and published state');
  assert.equal(visible(w, meta), false);
  d.querySelector('#assistant-review-button').click();
  assert.equal(d.querySelector('.assistant-workspace').dataset.assistantSection, 'review');
  assert.equal(d.querySelector('[data-lana-training-form]').dataset.step, '6');
  assert.equal(visible(w, meta), true);
  assert.ok(meta.contains(d.querySelector('[data-training-state]')));
  assert.ok(meta.contains(d.querySelector('[data-training-version]')));
  for (const selector of ['[data-validate-training]', '[data-publish-training]']) {
    assert.notEqual(w.getComputedStyle(d.querySelector(selector)).display, 'none', selector);
    assert.equal(d.querySelector(selector).disabled, false, selector);
  }
  const tab = d.querySelector('#assistant-tab-information');
  tab.click(); tab.focus();
  tab.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  assert.equal(d.activeElement.id, 'assistant-tab-answers');
  assert.equal(d.querySelector('.assistant-workspace').dataset.assistantSection, 'answers');
  assert.equal(visible(w, meta), false);
});

test('FAQ disclosures keep edited title and answer across areas and the channel center, and save the same fields', enabled, async t => {
  const { w, d, calls } = await setup(t);
  d.querySelector('#assistant-tab-answers').click();
  const row = d.querySelector('[data-faq-list] details.connections-repeat-row');
  assert.ok(row, 'FAQs use native details');
  assert.equal(row.open, false, 'saved questions start compact');
  const summary = row.querySelector('summary'), title = summary.querySelector('strong'), excerpt = summary.querySelector('span');
  assert.ok(title); assert.ok(excerpt);
  assert.match(title.textContent, /Cómo consulto/);
  assert.match(excerpt.textContent, /El equipo te orienta/);
  row.open = true;
  const question = row.querySelector('[name="faq_question"]'), answer = row.querySelector('[name="faq_answer"]');
  question.value = 'Pregunta editada de prueba'; question.dispatchEvent(new w.Event('input', { bubbles: true }));
  answer.value = 'Respuesta editada confirmada por la clínica.'; answer.dispatchEvent(new w.Event('input', { bubbles: true }));
  assert.match(title.textContent, /Pregunta editada/);
  assert.match(excerpt.textContent, /Respuesta editada/);
  d.querySelector('#assistant-tab-information').click();
  d.querySelector('#assistant-tab-answers').click();
  assert.equal(d.querySelector('[data-faq-list] details.connections-repeat-row'), row, 'navigation keeps the original fields');
  assert.equal(question.value, 'Pregunta editada de prueba');
  const back = d.querySelector('.assistant-workspace [data-select-workspace="channels"]');
  assert.ok(back, 'assistant keeps access to the channel center'); back.click();
  assert.equal(d.querySelector('.connections-shell').dataset.connectionsActive, 'channels');
  assert.equal(visible(w, d.querySelector('.connections-hero')), true);
  w.SmylConnectionsWorkspace.open('assistant');
  d.querySelector('#assistant-tab-answers').click();
  assert.equal(question.value, 'Pregunta editada de prueba');
  assert.equal(answer.value, 'Respuesta editada confirmada por la clínica.');
  const before = calls.filter(call => call.body?.action === 'draft').length;
  d.querySelector('[data-lana-training-form]').dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
  await until(() => calls.filter(call => call.body?.action === 'draft').length > before);
  const saved = calls.filter(call => call.body?.action === 'draft').at(-1).body.training.faq.find(item => item.id === row.dataset.rowId);
  assert.equal(saved.question, question.value); assert.equal(saved.answer, answer.value);
  assert.ok(!calls.some(call => call.body?.action === 'publish' || call.body?.action === 'send'));
});

test('a new FAQ opens and focuses its question and can be removed before publication', enabled, async t => {
  const { d } = await setup(t);
  d.querySelector('#assistant-tab-answers').click();
  const list = d.querySelector('[data-faq-list]'), before = list.children.length;
  d.querySelector('[data-add-faq]').click();
  const row = list.lastElementChild, input = row.querySelector('[name="faq_question"]');
  assert.equal(row.tagName, 'DETAILS'); assert.equal(row.open, true); assert.equal(d.activeElement, input);
  assert.equal(list.children.length, before + 1);
  row.querySelector('.connections-remove-row').click();
  assert.equal(list.children.length, before);
});

test('a team member can read but cannot edit, publish or administer the private library', enabled, async t => {
  const faq = Array.from({ length: 6 }, (_, i) => ({ id: 'faq-' + i, question: 'Pregunta ' + i, answer: 'Respuesta ' + i }));
  const { w, d, calls } = await setup(t, false, 'assistant', { faq });
  assert.equal(d.querySelector('[name="assistant_name"]').disabled, true);
  assert.equal(d.querySelector('[data-publish-training]').disabled, true);
  for (const selector of ['[data-autofill]', '[data-autofill-redo]', '[data-add-faq]', '[name="faq_question"]', '[name="faq_answer"]', '[data-faq-list] .connections-remove-row']) assert.equal(d.querySelector(selector).disabled, true, selector);
  w.SmylConnections.openAssistantSection('answers');
  const search = d.querySelector('[data-faq-search]');
  assert.equal(search.disabled, false);
  search.value = 'Respuesta 3';
  search.dispatchEvent(new w.Event('input', { bubbles: true }));
  assert.equal(d.querySelectorAll('[data-faq-list] details:not([hidden])').length, 1);
  d.querySelector('[data-faq-search-clear]').click();
  assert.equal(d.querySelectorAll('[data-faq-list] details:not([hidden])').length, 6);
  assert.equal(d.querySelector('[name="faq_answer"]').disabled, true);
  w.SmylConnections.openAssistantSection('materials');
  await until(() => d.querySelector('[data-library-status]')?.textContent.includes('propietario'));
  assert.equal(d.querySelector('[data-library-upload]').disabled, true);
  assert.equal(calls.filter(call => call.storage === 'list').length, 0);
});

test('FAQ search matches questions and answers without accents, preserves edits and never changes the draft', enabled, async t => {
  const { w, d, calls } = await setup(t);
  d.querySelector('#assistant-tab-answers').click();
  const list = d.querySelector('[data-faq-list]');
  const filter = d.querySelector('[data-faq-filter]'), search = filter.querySelector('[data-faq-search]');
  assert.ok(filter); assert.equal(filter.hidden, true, 'one FAQ does not need a search field');
  const original = list.firstElementChild;
  original.open = true;
  const question = original.querySelector('[name="faq_question"]'), answer = original.querySelector('[name="faq_answer"]');
  question.value = '¿Necesito valoración?'; question.dispatchEvent(new w.Event('input', { bubbles: true }));
  answer.value = 'Sí, confirma el miércoles.'; answer.dispatchEvent(new w.Event('input', { bubbles: true }));
  for (let i = 1; i < 6; i++) {
    d.querySelector('[data-add-faq]').click();
    const row = list.lastElementChild;
    row.querySelector('[name="faq_question"]').value = 'Pregunta de prueba ' + i;
    row.querySelector('[name="faq_answer"]').value = 'Respuesta de prueba ' + i;
    row.querySelector('[name="faq_answer"]').dispatchEvent(new w.Event('input', { bubbles: true }));
  }
  await until(() => !filter.hidden);
  const form = d.querySelector('[data-lana-training-form]');
  form.dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
  await until(() => !d.querySelector('[data-save-training]').disabled && /Borrador guardado/.test(d.querySelector('[data-training-state]').textContent));
  const writes = calls.filter(call => call.body?.action === 'draft').length;
  const snapshot = () => Array.from(list.children).map(row => ({ id: row.dataset.rowId,
    question: row.querySelector('[name="faq_question"]').value, answer: row.querySelector('[name="faq_answer"]').value, open: row.open }));
  const before = snapshot();
  const query = value => { search.value = value; search.dispatchEvent(new w.Event('input', { bubbles: true })); };
  query('MIERCOLES');
  assert.equal(Array.from(list.children).filter(row => !row.hidden).length, 1, 'answer text is searchable without accents');
  assert.equal(original.hidden, false);
  query('valoracion'); assert.equal(original.hidden, false, 'question text is searchable without accents');
  query('ninguna coincidencia'); assert.ok(Array.from(list.children).every(row => row.hidden));
  assert.match(filter.querySelector('[data-faq-search-status]').textContent, /No encontramos/);
  query('   '); assert.ok(Array.from(list.children).every(row => !row.hidden));
  search.dispatchEvent(new w.Event('change', { bubbles: true }));
  const enter = new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
  search.dispatchEvent(enter); assert.equal(enter.defaultPrevented, true, 'search Enter cannot submit the training form');
  assert.deepEqual(snapshot(), before); assert.equal(list.firstElementChild, original);
  form.dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
  await new Promise(resolve => w.setTimeout(resolve, 0));
  assert.equal(calls.filter(call => call.body?.action === 'draft').length, writes, 'searching must not dirty or save the draft');
  query('no coincide'); d.querySelector('[data-add-faq]').click();
  await until(() => search.value === '' && !list.lastElementChild.hidden);
  assert.ok(Array.from(list.children).every(row => !row.hidden));
  assert.equal(d.activeElement, list.lastElementChild.querySelector('[name="faq_question"]'));
  assert.equal(question.value, before[0].question); assert.equal(answer.value, before[0].answer);
  assert.ok(!calls.some(call => call.body?.action === 'publish' || call.body?.action === 'send'));
});

test('FAQ search handles an empty list, blank new rows and the six-question threshold', enabled, async t => {
  const { w, d } = await setup(t);
  d.querySelector('#assistant-tab-answers').click();
  const list = d.querySelector('[data-faq-list]'), filter = d.querySelector('[data-faq-filter]');
  const search = filter.querySelector('[data-faq-search]');
  list.firstElementChild.querySelector('.connections-remove-row').click();
  await until(() => list.children.length === 0 && filter.hidden);
  assert.equal(search.value, ''); assert.equal(visible(w, d.querySelector('.assistant-faq-empty')), true);
  for (let i = 0; i < 5; i++) d.querySelector('[data-add-faq]').click();
  await new Promise(resolve => w.setTimeout(resolve, 0));
  assert.equal(filter.hidden, true, 'five questions keep the compact layout');
  d.querySelector('[data-add-faq]').click(); await until(() => !filter.hidden);
  assert.ok(Array.from(list.children).every(row => !row.hidden));
  search.value = 'texto'; search.dispatchEvent(new w.Event('input', { bubbles: true }));
  assert.ok(Array.from(list.children).every(row => row.hidden), 'blank rows are safe to filter');
  filter.querySelector('[data-faq-search-clear]').click();
  assert.equal(search.value, ''); assert.ok(Array.from(list.children).every(row => !row.hidden));
  list.lastElementChild.querySelector('.connections-remove-row').click();
  await until(() => filter.hidden); assert.ok(Array.from(list.children).every(row => !row.hidden));
});

test('compact layout retains a single form, field examples and all catalog rows on small screens', enabled, async t => {
  const { w, d } = await setup(t, true, 'assistant', { narrow: true, longCatalog: true });
  const form = d.querySelector('[data-lana-training-form]');
  const groups = d.querySelectorAll('.assistant-information .assistant-fold');
  assert.equal(groups.length, 3);
  assert.ok([...groups].every(group => !group.open));
  assert.equal(form.querySelectorAll('[name="clinic_description"]').length, 1);
  d.querySelector('#assistant-review-button').click();
  d.querySelector('[data-train-review] [data-train-go="2"]').click();
  assert.equal(groups[0].open, true, 'review opens the correct collapsed group');
  const example = d.querySelector('[data-example-open="clinic_description"]');
  example.click();
  assert.equal(example.getAttribute('aria-expanded'), 'true');
  assert.equal(d.getElementById(example.getAttribute('aria-controls')).hidden, false);
  d.querySelector('[data-example-close="clinic_description"]').click();
  assert.equal(example.getAttribute('aria-expanded'), 'false');
  assert.equal(d.activeElement, example);
  await until(() => d.querySelector('[data-auto-services] .assistant-catalog-toggle'));
  for (const [key, shown, count] of [['branches', 2, 4], ['services', 3, 8]]) {
    const host = d.querySelector('[data-auto-' + key + ']');
    const toggle = host.querySelector('.assistant-catalog-toggle');
    const visibleCount = () => host.querySelectorAll('li:not([hidden])').length;
    assert.equal(visibleCount(), shown);
    toggle.click(); assert.equal(visibleCount(), count);
    toggle.click(); assert.equal(visibleCount(), shown);
  }
  assert.equal(form.querySelectorAll('[data-service-list] .connections-repeat-row').length, 8);
  assert.equal(d.querySelector('[data-ia-interruptor-slot]').closest('form'), null);
  assert.equal(w.document.querySelectorAll('.assistant-information').length, 1);
});

test('review rejects empty FAQ answers and only credits a completed preview of the current draft', enabled, async t => {
  const { w, d } = await setup(t);
  const choose = section => d.querySelector('#assistant-tab-' + section).click();
  const review = () => d.querySelector('#assistant-review-button').click();
  const testState = () => [...d.querySelectorAll('[data-ready-list] li')].find(row => row.textContent.includes('Borrador probado')).dataset.state;
  const preview = async mode => {
    choose('test');
    const picker = d.querySelector('[data-preview-source]');
    picker.value = mode; picker.dispatchEvent(new w.Event('change', { bubbles:true }));
    const form = d.querySelector('[data-lana-preview-form]');
    form.elements.message.value = 'Horario de ejemplo';
    form.dispatchEvent(new w.Event('submit', { bubbles:true, cancelable:true }));
    await until(() => d.querySelector('[data-lana-preview-chat]').textContent.includes('Respuesta sintética.'));
  };
  await preview('published'); review(); assert.equal(testState(), 'pending');
  await preview('draft'); review(); assert.equal(testState(), 'done');
  choose('answers');
  const answer = d.querySelector('[name="faq_answer"]');
  answer.value = ' '; answer.dispatchEvent(new w.Event('input', { bubbles:true }));
  review();
  assert.equal(d.querySelector('[data-train-review] [data-train-go="4"]').closest('li').dataset.state, 'pending');
  assert.equal(testState(), 'pending');
});
