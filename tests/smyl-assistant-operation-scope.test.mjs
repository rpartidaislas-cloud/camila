import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';

// Run the actual module functions without init(), external requests or a browser.
// Only rendering/data-source helpers are replaced; request/save/publish/preview
// remain the production functions, including their asynchronous boundaries.
const source = readFileSync(new URL('../smyl-connections.js', import.meta.url), 'utf8');

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

async function until(check) {
  for (let i = 0; i < 40; i++) {
    if (check()) return;
    await Promise.resolve();
  }
  throw new Error('The expected operation did not reach its asynchronous boundary.');
}

function harness() {
  const calls = [], notices = [];
  const elements = new Map();
  const make = () => ({ value: '', disabled: false, textContent: '', innerHTML: '', hidden: false,
    dataset: {}, elements: {}, querySelector: () => null, querySelectorAll: () => [],
    append() {}, replaceChildren() {}, setAttribute() {}, focus() {}, reset() {} });
  const previewInput = make(), previewButton = make(), sourceSelect = make();
  sourceSelect.value = 'draft';
  const trainingForm = make();
  trainingForm.querySelector = () => null;
  const saveButton = make(), publishButton = make();
  const versionList = make();
  elements.set('[data-lana-training-form]', trainingForm);
  elements.set('[data-save-training]', saveButton);
  elements.set('[data-publish-training]', publishButton);
  elements.set('[data-send-lana-preview]', previewButton);
  elements.set('[data-preview-source]', sourceSelect);
  elements.set('[data-training-versions]', versionList);
  const document = {
    readyState: 'loading', addEventListener() {},
    querySelector: selector => elements.get(selector) || null,
    querySelectorAll: () => [],
    getElementById: id => id === 'lana-preview-message' ? previewInput : null,
    createElement: () => make(),
  };
  const fixture = { schema_version: 2, assistant: { name: 'Prueba', tone: 'profesional', welcome_message: 'Original' },
    clinic: {}, services: [], faq: [], attention: {}, operations: {}, autonomy_level: 1 };
  const window = { tenantId: 'clinic-a', miUsuario: { id: 'owner-a' },
    sb: { auth: { getSession: async () => ({ data: { session: { access_token: 'test-session' } } }) } },
    addEventListener() {}, dispatchEvent() {}, confirm: () => true,
    __fixture: fixture, __notices: notices };
  const context = vm.createContext({ window, document, console, sb: window.sb, SUPA_URL: 'https://example.invalid', SUPA_KEY: 'test',
    crypto: webcrypto, AbortController, Headers, Response, URL, URLSearchParams, Event,
    setTimeout: () => 1, clearTimeout() {},
    fetch: async (url, options = {}) => {
      const gate = deferred(), body = options.body ? JSON.parse(options.body) : {};
      const call = { url: String(url), method: options.method || 'GET', action: body.action, body, headers: options.headers || {}, gate };
      calls.push(call);
      const value = await gate.promise;
      return new Response(JSON.stringify(value), { status: 200, headers: { 'Content-Type': 'application/json' } });
    },
  });
  const hook = `
    trainingFromForm = function () { return JSON.parse(JSON.stringify(window.__fixture)); };
    refreshAutoFacts = async function () { if (window.__refreshGate) await window.__refreshGate; };
    contextStatus = function (text, tone) { window.__notices.push({ text: text, tone: tone }); };
    previewStatus = function (text, tone) { window.__notices.push({ text: text, tone: tone }); };
    renderValidation = function () {};
    renderTrainingMeta = function () {};
    renderPreview = function () {};
    updateTrainingSteps = function () {};
    var actualLoadTrainingVersions = loadTrainingVersions;
    loadTrainingVersions = async function () {};
    loadTraining = async function () { window.__loadEntered = true; if (window.__loadGate) await window.__loadGate; return window.__loadResult !== false; };
    trainingPlaceholders = function () { return []; };
    window.__harness = { state: state, request: trainingRequest, save: saveTrainingDraft,
      publish: publishTraining, preview: sendPreview, resetPreview: resetPreview, autosave: runTrainingAutosave,
      syncScope: syncTrainingScope, previewMedia: previewMediaRules, validate: validateTraining,
      versions: actualLoadTrainingVersions, restore: restoreTraining };
  `;
  const marker = "  if (document.readyState === 'loading')";
  assert.ok(source.includes(marker), 'the module exposes its normal deferred-init boundary');
  vm.runInContext(source.replace(marker, hook + '\n' + marker), context, { filename: 'smyl-connections.js' });
  const api = window.__harness;
  Object.assign(api.state, { status: { connected: true, can_manage: true }, trainingLoaded: true,
    training: JSON.parse(JSON.stringify(fixture)), draftRevision: 1, publishedVersion: 1,
    published: JSON.parse(JSON.stringify(fixture)), editSeq: 0, dirty: false });
  return { ...api, window, calls, notices, previewInput, sourceSelect, versionList,
    previewForm: { elements: { message: previewInput }, querySelector: () => previewButton } };
}

test('a draft save waits for the server and preserves a confirmed revision', async () => {
  const h = harness();
  h.state.dirty = true;
  const saving = h.save(false);
  await until(() => h.calls.length === 1);
  assert.equal(h.calls[0].action, 'draft');
  assert.equal(h.state.draftRevision, 1);
  h.calls[0].gate.resolve({ draft: h.window.__fixture, draft_revision: 2 });
  await saving;
  assert.equal(h.state.draftRevision, 2);
  assert.equal(h.state.dirty, false);
});

test('a response started for another clinic is rejected before consumers can apply it', async () => {
  const h = harness();
  const pending = h.request('GET', 'training');
  await until(() => h.calls.length === 1);
  h.window.tenantId = 'clinic-b';
  h.calls[0].gate.resolve({ draft: { assistant: { name: 'Clinic A private draft' } } });
  await assert.rejects(pending);
});

test('concurrent draft save actions share one in-flight write', async () => {
  const h = harness();
  h.state.dirty = true;
  const first = h.save(false), second = h.save(false);
  await until(() => h.calls.length >= 1);
  // Let both callers reach fetch before resolving either response.
  for (let i = 0; i < 12; i++) await Promise.resolve();
  const writes = h.calls.filter(call => call.action === 'draft');
  for (const call of writes) call.gate.resolve({ draft: h.window.__fixture, draft_revision: 2 });
  await Promise.allSettled([first, second]);
  assert.equal(writes.length, 1, 'double actions must not race two writes at the same expected revision');
});

test('edits made during publication remain pending after the older snapshot is published', async () => {
  const h = harness(), original = JSON.parse(JSON.stringify(h.window.__fixture));
  const publishing = h.publish();
  await until(() => h.calls.some(call => call.action === 'validate'));
  h.calls.find(call => call.action === 'validate').gate.resolve({ valid: true, errors: [], warnings: [], score: { percent: 100 } });
  await until(() => h.calls.some(call => call.action === 'publish'));
  h.window.__fixture.assistant.welcome_message = 'New edit made during publication';
  h.state.editSeq++;
  h.state.dirty = true;
  h.calls.find(call => call.action === 'publish').gate.resolve({ published: original, published_version: 2 });
  await publishing;
  assert.equal(h.state.publishedVersion, 2);
  assert.equal(h.state.published.assistant.welcome_message, 'Original');
  assert.equal(h.state.dirty, true, 'publishing the earlier snapshot must not claim the new edit was saved');
});

test('resetting or changing the preview source discards an older asynchronous answer', async () => {
  const h = harness();
  h.previewInput.value = 'Pregunta ficticia';
  const previewing = h.preview({ preventDefault() {}, currentTarget: h.previewForm });
  await until(() => h.calls.some(call => call.action === 'preview'));
  h.sourceSelect.value = 'published';
  h.resetPreview();
  h.calls.find(call => call.action === 'preview').gate.resolve({ reply: 'Old draft answer', config_version: 1 });
  await previewing;
  assert.equal(h.state.previewHistory.length, 0, 'the cleared conversation must not receive an answer from its prior draft');
});

test('clearing a preview during draft preparation cancels the pending AI request', async () => {
  const h = harness();
  h.state.dirty = true;
  h.previewInput.value = 'Pregunta ficticia';
  const pending = h.preview({ preventDefault() {}, currentTarget: h.previewForm });
  await until(() => h.calls.some(call => call.action === 'draft'));
  h.resetPreview(new Event('click'));
  h.calls.find(call => call.action === 'draft').gate.resolve({ draft: h.window.__fixture, draft_revision: 2 });
  await pending;
  assert.equal(h.calls.some(call => call.action === 'preview'), false);
  assert.equal(h.state.previewHistory.length, 0);
  assert.equal(h.previewForm.querySelector().disabled, false);
});

test('an answer started by a prior actor is rejected even within the same clinic', async () => {
  const h = harness();
  const pending = h.request('GET', 'training');
  await until(() => h.calls.length === 1);
  h.window.miUsuario = { id: 'different-owner' };
  h.calls[0].gate.resolve({ draft: { assistant: { name: 'Prior actor draft' } } });
  await assert.rejects(pending);
});

test('manual save during autosave reuses the in-flight write', async () => {
  const h = harness();
  h.state.dirty = true;
  const automatic = h.autosave();
  await until(() => h.calls.some(call => call.action === 'draft'));
  const manual = h.save(true);
  for (let i = 0; i < 12; i++) await Promise.resolve();
  const writes = h.calls.filter(call => call.action === 'draft');
  for (const call of writes) call.gate.resolve({ draft: h.window.__fixture, draft_revision: 2 });
  await Promise.all([automatic, manual]);
  assert.equal(writes.length, 1);
  assert.equal(h.state.draftRevision, 2);
  assert.equal(h.state.dirty, false);
});

test('retry after a lost publication response keeps the same mutation key for that revision', async () => {
  const h = harness(), original = JSON.parse(JSON.stringify(h.window.__fixture));
  const first = h.publish();
  await until(() => h.calls.some(call => call.action === 'validate'));
  h.calls.find(call => call.action === 'validate').gate.resolve({ valid: true, errors: [], warnings: [] });
  await until(() => h.calls.some(call => call.action === 'publish'));
  const firstPublish = h.calls.find(call => call.action === 'publish');
  firstPublish.gate.reject(new Error('The server committed but its response was lost.'));
  await first;
  assert.equal(h.state.publishedVersion, 1, 'a lost response is not a confirmed success');
  const second = h.publish();
  await until(() => h.calls.filter(call => call.action === 'validate').length === 2);
  h.calls.filter(call => call.action === 'validate')[1].gate.resolve({ valid: true, errors: [], warnings: [] });
  await until(() => h.calls.filter(call => call.action === 'publish').length === 2);
  const secondPublish = h.calls.filter(call => call.action === 'publish')[1];
  assert.ok(firstPublish.headers['Idempotency-Key']);
  assert.equal(secondPublish.headers['Idempotency-Key'], firstPublish.headers['Idempotency-Key']);
  assert.equal(secondPublish.body.expected_revision, firstPublish.body.expected_revision);
  secondPublish.gate.resolve({ published: original, published_version: 2, replayed: true });
  await second;
  assert.equal(h.state.publishedVersion, 2);
});

test('changing preview mode during draft preparation does not start an obsolete AI request', async () => {
  const h = harness();
  h.state.dirty = true;
  h.previewInput.value = 'Question about the old draft';
  const previewing = h.preview({ preventDefault() {}, currentTarget: h.previewForm });
  await until(() => h.calls.some(call => call.action === 'draft'));
  h.sourceSelect.value = 'published';
  h.resetPreview();
  h.calls.find(call => call.action === 'draft').gate.resolve({ draft: h.window.__fixture, draft_revision: 2 });
  for (let i = 0; i < 40; i++) await Promise.resolve();
  const obsolete = h.calls.filter(call => call.action === 'preview');
  // Settle unexpected work so a failure cannot leave a dangling request.
  for (const call of obsolete) call.gate.resolve({ reply: 'Obsolete answer', config_version: 2 });
  await previewing;
  assert.equal(obsolete.length, 0, 'a changed source cancels the requested preview before it consumes an AI call');
  assert.equal(h.state.previewHistory.length, 0);
});

for (const changed of ['clinic', 'actor']) {
  test(`changing ${changed} clears prior configuration, operation flags and the mounted library`, () => {
    const h = harness();
    h.syncScope();
    let disposed = 0, closedEditors = 0;
    h.window.SmylMediaReplies = { closeEditor() { closedEditors++; } };
    Object.assign(h.state, { materialLibrary: { dispose() { disposed++; } },
      savingDraft: true, publishing: true, dirty: true, previewHistory: [{ role: 'user', content: 'Prior clinic question' }],
      publishMutation: { revision: 1, key: 'prior-key' } });
    const generation = h.state.previewGeneration || 0;
    if (changed === 'clinic') h.window.tenantId = 'clinic-b';
    else h.window.miUsuario = { id: 'actor-b' };
    h.syncScope();
    assert.equal(disposed, 1);
    assert.equal(closedEditors, 1, 'a private rule editor from the prior actor or clinic is closed');
    for (const property of ['training', 'published', 'materialLibrary', 'draftSavePromise', 'publishMutation']) {
      assert.equal(h.state[property], null, property);
    }
    assert.equal(h.state.trainingLoaded, false);
    assert.equal(h.state.draftRevision, 0);
    assert.equal(h.state.publishedVersion, 0);
    assert.equal(h.state.savingDraft, false);
    assert.equal(h.state.publishing, false);
    assert.equal(h.state.dirty, false);
    assert.equal(h.state.previewHistory.length, 0);
    assert.ok(h.state.previewGeneration > generation);
    h.syncScope();
    assert.equal(disposed, 1, 'an unchanged scope does not dispose the new workspace again');
    assert.equal(closedEditors, 1);
  });
}

test('media preview checks active rules and signs private files without sending or activating anything', async () => {
  const h = harness(), operations = [];
  h.window.SmylMediaReplies = { bucket: 'smyl-assistant-media' };
  h.window.sb.rpc = async (name, params) => {
    operations.push({ name, params });
    return { data: [{ title: 'Ejemplo', reply_text: 'Texto de prueba', asset: 'clinic-a/example.mp4' }] };
  };
  h.window.sb.storage = { from(bucket) { assert.equal(bucket, 'smyl-assistant-media'); return {
    async createSignedUrl(asset, seconds) { operations.push({ asset, seconds }); return { data: { signedUrl: 'https://media.example.invalid/private-preview' } }; },
  }; } };
  const result = await h.previewMedia('Pide un video de ejemplo', 'instagram', 'clinic-a:owner-a');
  assert.equal(operations.length, 2);
  assert.equal(operations[0].name, 'smyl_suggest_media_reply');
  assert.equal(operations[0].params.p_message, 'Pide un video de ejemplo');
  assert.equal(operations[0].params.p_channel, 'instagram');
  assert.equal(operations[1].asset, 'clinic-a/example.mp4');
  assert.equal(operations[1].seconds, 600);
  assert.equal(result.items[0].kind, 'video');
  assert.equal(result.items[0].url, 'https://media.example.invalid/private-preview');
  assert.equal(result.error, '');
  assert.equal(h.calls.length, 0, 'the media check does not call messaging or training mutations');
});

test('media preview distinguishes a failed check from a confirmed absence of active matches', async () => {
  const h = harness();
  h.window.sb.rpc = async () => ({ error: { message: 'Rules unavailable' } });
  const failed = await h.previewMedia('Pregunta', 'whatsapp', 'clinic-a:owner-a');
  assert.equal(failed.items.length, 0);
  assert.ok(failed.error);
  h.window.sb.rpc = async () => ({ data: [] });
  const unmatched = await h.previewMedia('Pregunta', 'whatsapp', 'clinic-a:owner-a');
  assert.equal(unmatched.items.length, 0);
  assert.equal(unmatched.error, '');
});

test('media rules returned after a clinic change are discarded before signing any file', async () => {
  const h = harness(), gate = deferred();
  let signed = 0;
  h.window.SmylMediaReplies = { bucket: 'smyl-assistant-media' };
  h.window.sb.rpc = () => gate.promise;
  h.window.sb.storage = { from: () => ({ createSignedUrl: async () => { signed++; return { data: {} }; } }) };
  const pending = h.previewMedia('Pregunta', 'whatsapp', 'clinic-a:owner-a');
  h.window.tenantId = 'clinic-b';
  gate.resolve({ data: [{ title: 'Old clinic file', asset: 'clinic-a/old.png' }] });
  await assert.rejects(pending);
  assert.equal(signed, 0);
});

test('an older backend that drops extended policies leaves the edited form pending and reports the incompatibility', async () => {
  const h = harness();
  h.window.__fixture.attention.invoice_policy = 'Política de facturación que debe conservarse.';
  h.window.__fixture.operations.allowed_memory = 'Preferencias de la conversación.';
  h.state.dirty = true;
  const saving = h.save(true);
  await until(() => h.calls.some(call => call.action === 'draft'));
  const legacy = cloneForLegacy(h.window.__fixture);
  h.calls.find(call => call.action === 'draft').gate.resolve({ draft: legacy, draft_revision: 2 });
  await assert.rejects(saving, /no conservó todos los ajustes/);
  assert.equal(h.state.dirty, true);
  assert.equal(h.state.autosaveFailed, true);
  assert.equal(h.state.trainingSchema, 1);
  assert.equal(h.state.draftRevision, 2, 'a retry uses the server revision even though its schema was incomplete');
  assert.equal(h.window.__fixture.attention.invoice_policy, 'Política de facturación que debe conservarse.');
  assert.equal(h.window.__fixture.operations.allowed_memory, 'Preferencias de la conversación.');
});

function cloneForLegacy(value) {
  const result = JSON.parse(JSON.stringify(value));
  result.schema_version = 1;
  delete result.attention.invoice_policy;
  delete result.operations;
  return result;
}

test('an autosave failure from a previous clinic does not disable autosave in the new clinic', async () => {
  const h = harness();
  h.syncScope(); h.state.dirty = true;
  const pending = h.autosave();
  await until(() => h.calls.some(call => call.action === 'draft'));
  h.window.tenantId = 'clinic-b'; h.syncScope();
  const noticeCount = h.notices.length;
  h.calls.find(call => call.action === 'draft').gate.resolve({ draft: h.window.__fixture, draft_revision: 2 });
  await pending;
  assert.equal(h.state.autosaveFailed, false);
  assert.equal(h.notices.length, noticeCount, 'the old operation must not replace the new scope status');
});

test('an old versions request does not erase the new clinic history when it is discarded', async () => {
  const h = harness();
  h.syncScope();
  const pending = h.versions();
  await until(() => h.calls.length === 1);
  h.window.tenantId = 'clinic-b'; h.syncScope();
  h.versionList.innerHTML = 'History already loaded for clinic B';
  h.calls[0].gate.resolve({ versions: [{ version: 2 }] });
  await pending;
  assert.equal(h.versionList.innerHTML, 'History already loaded for clinic B');
});

test('validation begun before a clinic change does not start a write in the new clinic', async () => {
  const h = harness(), gate = deferred();
  h.syncScope(); h.window.__refreshGate = gate.promise;
  const pending = h.validate();
  await Promise.resolve();
  h.window.tenantId = 'clinic-b'; h.syncScope();
  const noticeCount = h.notices.length;
  gate.resolve();
  await pending;
  assert.equal(h.calls.length, 0, 'no draft or validate request may cross to the new clinic');
  assert.equal(h.notices.length, noticeCount);
});

test('a restore completed in an old scope does not clear the new clinic conversation', async () => {
  const h = harness(), gate = deferred();
  h.syncScope(); h.window.__loadGate = gate.promise;
  const pending = h.restore(1);
  await until(() => h.calls.some(call => call.action === 'restore'));
  h.calls.find(call => call.action === 'restore').gate.resolve({ draft_revision: 2 });
  await until(() => h.window.__loadEntered);
  h.window.tenantId = 'clinic-b'; h.syncScope();
  h.state.previewHistory.push({ role: 'user', content: 'Clinic B conversation' });
  const noticeCount = h.notices.length;
  gate.resolve();
  await pending;
  assert.equal(h.state.previewHistory.length, 1);
  assert.equal(h.state.previewHistory[0].content, 'Clinic B conversation');
  assert.equal(h.notices.length, noticeCount);
});

test('a slow restore preserves edits made after its confirmation instead of reloading the form', async () => {
  const h = harness();
  const pending = h.restore(1);
  await until(() => h.calls.some(call => call.action === 'restore'));
  h.window.__fixture.assistant.welcome_message = 'Edit made after confirming restore';
  h.state.editSeq++;
  h.state.dirty = true;
  h.calls.find(call => call.action === 'restore').gate.resolve({ draft_revision: 2 });
  await pending;
  assert.equal(h.state.dirty, true, 'a confirmed older restoration must not mark newer local edits as saved');
  assert.equal(h.window.__fixture.assistant.welcome_message, 'Edit made after confirming restore');
  assert.equal(h.window.__loadEntered, undefined, 'reloading the restored snapshot would replace the newer local form');
  assert.equal(h.state.draftRevision, 2, 'the next explicit save must use the confirmed server revision');
});

test('a restored version whose form cannot be loaded reports the load failure instead of success', async () => {
  const h = harness();
  h.window.__loadResult = false;
  const pending = h.restore(1);
  await until(() => h.calls.some(call => call.action === 'restore'));
  h.calls.find(call => call.action === 'restore').gate.resolve({ draft_revision: 2 });
  await pending;
  assert.equal(h.window.__loadEntered, true, 'restoration must try to load the restored server snapshot');
  assert.equal(h.state.draftRevision, 2, 'the restoration itself was confirmed by the server');
  assert.ok(h.notices.some(notice => notice.tone === 'error' && /cargar/i.test(notice.text)),
    'the user must see that the restored version could not be loaded');
  assert.ok(!h.notices.some(notice => /restaurada como borrador/i.test(notice.text)),
    'a failed form reload must not be announced as a completed restoration');
});
