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

async function setup(t, owner = true, tab = 'assistant') {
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
  w.matchMedia = query => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  w.HTMLElement.prototype.scrollIntoView = function () {};
  w.HTMLMediaElement.prototype.pause = function () {};
  w.HTMLMediaElement.prototype.load = function () {};
  w.ir = route => { d.querySelectorAll('.pantalla').forEach(el => el.classList.toggle('activa', el.id === 'p-' + route)); return true; };
  const training = { schema_version: 2, assistant: { name: 'Asistente de prueba', tone: 'profesional', welcome_message: 'Hola, soy un asistente virtual de prueba.' },
    clinic: { description: 'Clínica sintética para comprobar la interfaz.', location: 'Centro de prueba', hours: 'Horario de prueba', specialties: '', contact_channels: '', access_info: '', minor_policy: '', languages: 'Español' },
    services: [{ id: 'service-demo', name: 'Valoración', description: 'Revisión profesional.', pricing_note: 'Requiere valoración.' }],
    faq: [{ id: 'faq-demo', question: '¿Cómo consulto?', answer: 'El equipo te orienta.' }],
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
    smyl_branches: [{ id: 'branch-demo', name: 'Sucursal de prueba', is_default: true, address_line: 'Dirección de prueba', city: 'Ciudad', state: 'Estado', phone: '0000000000', active: true }],
    smyl_clinic_hours: [{ branch_id: 'branch-demo', weekday: 1, starts_at: '09:00', ends_at: '18:00', active: true }],
    smyl_services: [{ id: 'service-demo', name: 'Valoración', category: 'General', duration_minutes: 30, reference_price: null, active: true }],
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
  for (const file of ['smyl-connections.js', 'smyl-media-replies.js', 'smyl-navigation.js']) w.eval(read(file));
  await until(() => w.SmylConnectionsWorkspace && d.querySelector('.assistant-workspace'));
  w.SmylConnectionsWorkspace.open(tab);
  await until(() => d.querySelector('[data-training-version]')?.textContent.includes('Versión 1'));
  assert.equal(errors.length, 0, errors.map(error => error.message).join('\n'));
  return { w, d, calls, errors };
}

test('the actual connections/navigation/media modules mount five assistant areas without initialization errors', enabled, async t => {
  const { d, errors } = await setup(t);
  assert.equal(d.querySelectorAll('.assistant-section-tabs [role="tab"]').length, 5);
  assert.equal(d.querySelector('.assistant-workspace').dataset.assistantSection, 'information');
  assert.equal(d.querySelector('[name="assistant_name"]').value, 'Asistente de prueba');
  assert.equal(d.querySelectorAll('.connections-preview').length, 1);
  assert.equal(errors.length, 0);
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
  d.querySelector('#assistant-review-button').click();
  assert.equal(d.querySelector('.assistant-workspace').dataset.assistantSection, 'review');
  assert.equal(d.querySelector('[data-lana-training-form]').dataset.step, '6');
  for (const selector of ['[data-validate-training]', '[data-publish-training]']) {
    assert.notEqual(w.getComputedStyle(d.querySelector(selector)).display, 'none', selector);
    assert.equal(d.querySelector(selector).disabled, false, selector);
  }
  const tab = d.querySelector('#assistant-tab-information');
  tab.click(); tab.focus();
  tab.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  assert.equal(d.activeElement.id, 'assistant-tab-answers');
  assert.equal(d.querySelector('.assistant-workspace').dataset.assistantSection, 'answers');
});

test('a team member can read but cannot edit, publish or administer the private library', enabled, async t => {
  const { w, d, calls } = await setup(t, false);
  assert.equal(d.querySelector('[name="assistant_name"]').disabled, true);
  assert.equal(d.querySelector('[data-publish-training]').disabled, true);
  w.SmylConnections.openAssistantSection('materials');
  await until(() => d.querySelector('[data-library-status]')?.textContent.includes('propietario'));
  assert.equal(d.querySelector('[data-library-upload]').disabled, true);
  assert.equal(calls.filter(call => call.storage === 'list').length, 0);
});
