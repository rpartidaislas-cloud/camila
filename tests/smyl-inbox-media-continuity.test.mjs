import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
let JSDOM;
try { ({ JSDOM } = createRequire(import.meta.url)('jsdom')); }
catch (_) {
  try { ({ JSDOM } = createRequire(path.join(process.env.SMYL_JSDOM_DIR || path.resolve(root, '../../.tmp/assistant-ui-tools'), 'loader.cjs'))('jsdom')); }
  catch (error) { if (process.env.SMYL_REQUIRE_DOM === '1') throw error; }
}
const enabled = { skip: !JSDOM };
const source = readFileSync(new URL('../smyl-inbox.js', import.meta.url), 'utf8');
const contextSource = readFileSync(new URL('../smyl-media-context.js', import.meta.url), 'utf8');
const bootstrap = "  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();";
assert.ok(source.includes(bootstrap), 'the integration harness must suppress only the application bootstrap');
const rule = { id: 'media-carillas', title: 'Carillas', asset: 'clinic-test/carillas.mp4', reply_text: 'Te compartimos un video informativo.' };
const clone = value => JSON.parse(JSON.stringify(value));
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };
const tick = () => new Promise(resolve => setImmediate(resolve));
async function until(check) {
  for (let i = 0; i < 50; i++) { if (check()) return; await tick(); }
  throw new Error('The media suggestion did not reach its expected state.');
}

function setup(t, { contextual = true, helpers = true, realContext = false, matches = [rule] } = {}) {
  const dom = new JSDOM('<!doctype html><form data-inbox-composer><div data-media-offer hidden></div><div data-compose-context hidden></div><textarea id="smyl-inbox-message" name="message"></textarea><input data-compose-file type="file"><p data-compose-save-warning hidden></p></form>',
    { url: 'https://smyl.example/app.html', runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window, d = w.document, rpc = [], downloads = [], sends = [], alerts = [];
  t.after(() => w.close());
  w.tenantId = 'synthetic-clinic';
  w.confirm = () => true; w.alert = message => alerts.push(message);
  w.fetch = async (...args) => { sends.push(args); throw new Error('No delivery is permitted in this test.'); };
  let rpcImpl = () => ({ data: clone(matches), error: null });
  let downloadImpl = () => ({ data: new w.Blob(['synthetic-media'], { type: 'video/mp4' }), error: null });
  w.sb = { rpc: async (name, args) => { rpc.push({ name, args: clone(args) }); return rpcImpl(rpc.length, args); },
    storage: { from: bucket => ({ download: async asset => { downloads.push({ bucket, asset }); return downloadImpl(asset); } }) } };
  w.SmylMediaReplies = { bucket: 'smyl-assistant-media', filename: asset => asset.split('/').at(-1) };
  if (helpers) {
    w.eval(contextSource);
    if (!realContext) w.SmylMediaContext = { ...w.SmylMediaContext,
    // Scoped-context and format semantics are covered by their own module's tests.
    // Here they deliberately remain stubs so this tests the real inbox integration.
    previousPatientText: items => contextual ? items.find(item => item.id === 'topic')?.content || '' : '',
    requestText: (current, previous) => current === 'No me mandes nada' ? '' : previous ? previous + '\n' + current.trim() : current.trim(),
    matchesFormat: (current, asset) => !/videos/i.test(current) || /\.mp4$/i.test(asset),
    };
  }
  // Evaluate all real inbox functions without mounting unrelated application panels.
  // Production gets no test export; the original composer, permissions, RPC and
  // attachment selection functions remain intact in this in-memory module.
  w.eval(source.replace(bootstrap, '  window.__inboxMediaTest = { state, render: function () { renderFileSuggestion(mediaSuggestionItems()); }, bumpAccess: function () { accessEpoch++; } };'));
  const api = w.__inboxMediaTest, state = api.state;
  state.actor = { id: 'synthetic-actor', role: 'owner', chat_access: 'coordinator' };
  const conv = { id: 'conversation-test', tenant_id: 'synthetic-clinic', channel: 'whatsapp', can_operate: true, whatsapp_window: { expires_at: new Date(Date.now() + 3600000).toISOString() } };
  state.conversations = [conv]; state.selectedId = conv.id;
  state.messages[conv.id] = [
    { id: 'topic', role: 'user', author_type: 'patient', content: 'Quiero conocer las carillas', created_at: '2026-12-06T12:00:00Z' },
    { id: 'request', role: 'user', author_type: 'patient', content: contextual ? '¿Tienen videos?' : '¿Tienen videos de carillas?', created_at: '2026-12-06T12:01:00Z' },
  ];
  const box = d.querySelector('[data-media-offer]'), input = d.querySelector('#smyl-inbox-message');
  const offer = async () => { api.render(); await until(() => !box.hidden); return box.querySelector('button'); };
  return { w, d, state, conv, api, box, input, offer, rpc, downloads, sends, alerts,
    setRpc: fn => { rpcImpl = fn; }, setDownload: fn => { downloadImpl = fn; } };
}

test('the real inbox uses the previous patient topic, filters format and only prepares after a manual action', enabled, async t => {
  const h = setup(t, { matches: [rule, { ...rule, id: 'photo', asset: 'clinic-test/carillas.jpg', title: 'Fotografía' }] });
  const button = await h.offer();
  assert.deepEqual(h.rpc[0], { name: 'smyl_suggest_media_reply', args: { p_message: 'Quiero conocer las carillas\n¿Tienen videos?', p_channel: 'whatsapp' } });
  assert.match(h.box.textContent, /mensaje anterior del paciente/);
  assert.equal(h.box.querySelector('select').options.length, 1, 'a requested video cannot offer a photo');
  assert.equal(h.downloads.length, 0); assert.equal(h.state.attachment, null); assert.equal(h.input.value, '');
  button.click(); await until(() => h.state.attachment);
  assert.equal(h.rpc.length, 2, 'the active rules are revalidated before downloading');
  assert.equal(h.downloads[0].asset, rule.asset);
  assert.equal(h.state.attachment.name, 'carillas.mp4'); assert.equal(h.input.value, rule.reply_text);
  assert.equal(h.box.hidden, true); assert.deepEqual(h.sends, []);
});

test('ambiguous continuity requires an explicit choice before it can prepare either file', enabled, async t => {
  const other = { ...rule, id: 'media-design', title: 'Diseño de sonrisa', asset: 'clinic-test/design.mp4', reply_text: 'Otra respuesta aprobada.' };
  const h = setup(t, { matches: [rule, other] }), button = await h.offer();
  const picker = h.box.querySelector('select');
  assert.equal(picker.value, ''); assert.equal(picker.hidden, false); assert.equal(button.disabled, true);
  button.click(); await tick(); assert.equal(h.rpc.length, 1); assert.equal(h.downloads.length, 0);
  picker.value = other.id; picker.dispatchEvent(new h.w.Event('change'));
  assert.equal(button.disabled, false); button.click(); await until(() => h.state.attachment);
  assert.equal(h.downloads[0].asset, other.asset); assert.equal(h.input.value, other.reply_text); assert.deepEqual(h.sends, []);
});

test('the original one-message path still works when context helpers are absent', enabled, async t => {
  const h = setup(t, { contextual: false, helpers: false }), button = await h.offer();
  assert.equal(h.rpc[0].args.p_message, '¿Tienen videos de carillas?');
  assert.doesNotMatch(h.box.textContent, /mensaje anterior/);
  button.click(); await until(() => h.state.attachment); assert.equal(h.input.value, rule.reply_text); assert.deepEqual(h.sends, []);
});

test('the real shared helper and real inbox prepare a scoped follow-up video together', enabled, async t => {
  const h = setup(t, { realContext: true });
  assert.equal(typeof h.w.SmylMediaContext.sameThread, 'function', 'scope checks use the real shared helper');
  const button = await h.offer();
  assert.equal(h.rpc[0].args.p_message, 'Quiero conocer las carillas\n¿Tienen videos?');
  assert.match(h.box.textContent, /mensaje anterior del paciente/);
  button.click(); await until(() => h.state.attachment);
  assert.equal(h.input.value, rule.reply_text); assert.equal(h.state.attachment.name, 'carillas.mp4'); assert.deepEqual(h.sends, []);
});

for (const [name, change] of [
  ['previous topic', h => { h.state.messages[h.conv.id][0].content = 'Ahora pregunto por ortodoncia'; }],
  ['current request', h => { h.state.messages[h.conv.id][1].content = 'Mejor quiero una cita'; }],
  ['channel', h => { h.conv.channel = 'instagram'; }],
  ['WhatsApp window expiry', h => { h.conv.whatsapp_window.expires_at = new Date(Date.now() - 1000).toISOString(); }],
  ['WhatsApp window revision', h => { h.conv.whatsapp_window.expires_at = new Date(Date.now() + 7200000).toISOString(); }],
  ['role or conversation access', h => { h.conv.can_operate = false; }],
  ['access epoch', h => { h.api.bumpAccess(); }],
  ['clinic', h => { h.w.tenantId = 'new-clinic'; }],
  ['a new team response', h => { h.state.messages[h.conv.id].push({ id: 'team-response', role: 'assistant', author_type: 'team', content: 'Ya respondimos', created_at: '2026-12-06T12:02:00Z' }); }],
]) {
  test('an asynchronous lookup cannot offer or prepare after a changed ' + name, enabled, async t => {
    const h = setup(t), pending = deferred();
    h.setRpc(() => pending.promise); h.api.render(); change(h);
    pending.resolve({ data: clone([rule]), error: null }); await tick();
    assert.equal(h.box.hidden, true); assert.equal(h.downloads.length, 0); assert.equal(h.input.value, '');
  });
  test('preparation rechecks the ' + name + ' after its rules revalidation', enabled, async t => {
    const h = setup(t), button = await h.offer(), pending = deferred();
    h.setRpc(() => pending.promise); button.click(); change(h);
    pending.resolve({ data: clone([rule]), error: null }); await tick();
    assert.equal(h.downloads.length, 0); assert.equal(h.state.attachment, null); assert.equal(h.input.value, ''); assert.equal(button.disabled, true);
  });
}

for (const field of ['asset', 'reply_text']) {
  test('a rule that changes its ' + field + ' cannot silently replace the offered version', enabled, async t => {
    const h = setup(t), button = await h.offer();
    h.setRpc(() => ({ data: [{ ...rule, [field]: field === 'asset' ? 'clinic-test/new.mp4' : 'Una respuesta cambiada.' }] }));
    button.click(); await tick();
    assert.equal(h.downloads.length, 0); assert.equal(h.state.attachment, null); assert.equal(h.input.value, '');
    assert.equal(button.disabled, true); assert.match(h.box.textContent, /archivo cambió/);
  });
}

test('a newly ambiguous context after revalidation cannot keep an automatic single choice', enabled, async t => {
  const h = setup(t), button = await h.offer();
  h.setRpc(() => ({ data: [clone(rule), { ...rule, id: 'second', asset: 'clinic-test/second.mp4' }] }));
  button.click(); await tick(); assert.equal(h.downloads.length, 0); assert.equal(button.disabled, true);
});

for (const [name, change] of [
  ['draft text', h => { h.input.value = 'Una edición humana reciente'; }],
  ['attachment', h => { h.state.attachment = new h.w.File(['manual'], 'manual.jpg', { type: 'image/jpeg' }); }],
  ['reply context', h => { h.state.replyTo = { id: 'manual-reply', content: 'Respuesta manual' }; }],
  ['patient context', h => { h.state.messages[h.conv.id][0].content = 'Un tema distinto'; }],
  ['channel', h => { h.conv.channel = 'messenger'; }],
  ['WhatsApp window', h => { h.conv.whatsapp_window.expires_at = new Date(Date.now() - 1000).toISOString(); }],
]) {
  test('a completed download cannot overwrite a changed ' + name, enabled, async t => {
    const h = setup(t), button = await h.offer(), pending = deferred();
    h.setDownload(() => pending.promise); button.click(); await until(() => h.downloads.length === 1);
    change(h); const expected = { text: h.input.value, attachment: h.state.attachment, reply: h.state.replyTo };
    pending.resolve({ data: new h.w.Blob(['late'], { type: 'video/mp4' }) }); await tick();
    assert.equal(h.input.value, expected.text); assert.equal(h.state.attachment, expected.attachment); assert.equal(h.state.replyTo, expected.reply);
    assert.deepEqual(h.sends, []);
  });
}

test('an assistant attachment clears the offer for the completed request', enabled, async t => {
  const h = setup(t, { realContext: true });
  await h.offer();
  h.state.messages[h.conv.id].push({ id: 'automatic', role: 'assistant', author_type: 'assistant', media_type: 'video', created_at: '2026-12-06T12:02:00Z' });
  h.api.render(); await tick();
  assert.equal(h.box.hidden, true); assert.equal(h.rpc.length, 1); assert.equal(h.sends.length, 0);
});

test('empty context, team follow-ups and missing response permission do not query suggestions', enabled, async t => {
  const h = setup(t);
  h.state.messages[h.conv.id][1].content = 'No me mandes nada'; h.api.render(); await tick(); assert.equal(h.rpc.length, 0);
  h.state.messages[h.conv.id][1].content = '¿Tienen videos?'; h.state.actor.chat_access = 'none'; h.api.render(); await tick(); assert.equal(h.rpc.length, 0);
  h.state.actor.chat_access = 'coordinator'; h.state.messages[h.conv.id][1].author_type = 'team'; h.state.messages[h.conv.id][1].role = 'assistant'; h.api.render(); await tick();
  assert.equal(h.rpc.length, 0); assert.equal(h.box.hidden, true); assert.deepEqual(h.sends, []);
});

for (const [name, change] of [
  ['explicit team author with a user role', (last) => { last.author_type = 'team'; }],
  ['explicit assistant author with a user role', (last) => { last.author_type = 'assistant'; }],
  ['unknown author with a user role', (last) => { last.author_type = 'unknown'; }],
  ['system role', (last) => { last.role = 'system'; }],
  ['system author', (last) => { last.author_type = 'system'; last.role = 'assistant'; }],
  ['foreign thread', (last) => { last.conversation_id = 'another-thread'; }],
  ['foreign channel', (last) => { last.channel = 'instagram'; }],
  ['foreign tenant', (last) => { last.tenant_id = 'another-clinic'; }],
  ['media message', (last) => { last.media_type = 'video'; }],
  ['media URL', (last) => { last.media_url = 'https://example.invalid/private.mp4'; }],
  ['placeholder flag', (last) => { last.placeholder = true; }],
  ['placeholder text', (last) => { last.content = '[Imagen]'; }],
  ['empty text', (last) => { last.content = '  '; }],
  ['non-text payload', (last) => { last.content = { text: '¿Tienen videos?' }; }],
]) {
  test('the latest ' + name + ' cannot reuse an older patient request', enabled, async t => {
    const h = setup(t); change(h.state.messages[h.conv.id][1]); h.api.render(); await tick();
    assert.equal(h.rpc.length, 0); assert.equal(h.box.hidden, true); assert.equal(h.downloads.length, 0);
  });
}

test('unknown channels, a foreign selected tenant or a missing conversation never query media', enabled, async t => {
  const h = setup(t);
  h.conv.channel = 'email'; h.api.render(); await tick(); assert.equal(h.rpc.length, 0);
  h.conv.channel = 'whatsapp'; h.conv.tenant_id = 'another-clinic'; h.api.render(); await tick(); assert.equal(h.rpc.length, 0);
  h.state.selectedId = null; assert.doesNotThrow(() => h.api.render()); await tick(); assert.equal(h.rpc.length, 0);
});
