import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { File } from 'node:buffer';

const source = readFileSync(new URL('../smyl-media-replies.js', import.meta.url), 'utf8');
const clinic = '11111111-1111-4111-8111-111111111111';
const treatment = '44444444-4444-4444-8444-444444444444';
const video = clinic + '/id~ejemplo.mp4', photo = clinic + '/id~sonrisa.png', audio = clinic + '/id~indicaciones.m4a';
const flush = () => new Promise(resolve => setImmediate(resolve));
const deferred = () => { let resolve; const promise = new Promise(yes => { resolve = yes; }); return { promise, resolve }; };
const clone = value => JSON.parse(JSON.stringify(value));

// A small DOM adapter runs the production dialog and asynchronous handlers.
// No browser, external network, messaging service or database is involved.
class Element {
  constructor(tag = 'div') {
    this.tagName = tag.toLowerCase(); this.children = []; this.attributes = {}; this.dataset = {};
    this.className = ''; this.value = ''; this.hidden = false; this.disabled = false; this._text = '';
    this.paused = true; this.readyState = 0; this.complete = false; this.naturalWidth = 0;
  }
  set textContent(value) { this._text = String(value); this.children = []; }
  get textContent() { return this._text + this.children.map(child => child.textContent || '').join(''); }
  set innerHTML(value) {
    this.children = []; this._text = '';
    const stack = [this], voids = new Set(['input', 'img', 'br', 'hr']);
    for (const token of value.matchAll(/<\/?[a-z][^>]*>|[^<]+/gi)) {
      const text = token[0];
      if (text.startsWith('</')) { if (stack.length > 1) stack.pop(); continue; }
      if (!text.startsWith('<')) { stack.at(-1)._text += text; continue; }
      const tag = text.match(/^<([a-z]+)/i)[1].toLowerCase(), element = new Element(tag);
      for (const attr of text.slice(tag.length + 1, -1).matchAll(/([\w-]+)(?:="([^"]*)")?/g)) element.setAttribute(attr[1], attr[2] ?? '');
      stack.at(-1).append(element); if (!voids.has(tag)) stack.push(element);
    }
  }
  append(...nodes) { for (let child of nodes) { if (typeof child === 'string') { const node = new Element('text'); node.textContent = child; child = node; } child.parentNode = this; this.children.push(child); } }
  replaceChildren(...nodes) { this.children = []; this._text = ''; this.append(...nodes); }
  setAttribute(name, value) {
    this.attributes[name] = String(value);
    if (['class', 'type'].includes(name)) this[name === 'class' ? 'className' : name] = String(value);
    if (['disabled', 'hidden'].includes(name)) this[name] = true;
    if (name.startsWith('data-')) this.dataset[name.slice(5).replace(/-([a-z])/g, (_, char) => char.toUpperCase())] = String(value);
  }
  removeAttribute(name) { delete this.attributes[name]; if (name === 'src') this.src = ''; }
  matches(selector) {
    return selector.split(',').some(part => {
      part = part.trim(); const not = part.match(/:not\(([^)]+)\)/);
      if (not && this.matches(not[1])) return false;
      part = part.replace(/:not\([^)]+\)/g, '');
      if (part.includes(':checked') && !this.checked) return false;
      const tag = part.match(/^[a-z]+/i)?.[0]; if (tag && tag !== this.tagName) return false;
      const cls = part.match(/\.([\w-]+)/)?.[1]; if (cls && !this.className.split(/\s+/).includes(cls)) return false;
      for (const attr of part.matchAll(/\[([\w-]+)(?:="?([^\]"']+)"?)?\]/g)) {
        const value = this.attributes[attr[1]] ?? (attr[1] === 'type' ? this.type : undefined);
        if (value === undefined || attr[2] !== undefined && value !== attr[2]) return false;
      }
      return true;
    });
  }
  querySelectorAll(selector) { return this.children.flatMap(child => [...(child.matches(selector) ? [child] : []), ...child.querySelectorAll(selector)]); }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  get options() { return this.children.filter(child => child.tagName === 'option'); }
  add(child) { this.append(child); }
  focus() {}
  pause() { this.paused = true; }
  load() {}
  showModal() { this.open = true; }
  close() { this.open = false; this.onclose?.(); }
  remove() { if (this.parentNode) this.parentNode.children = this.parentNode.children.filter(child => child !== this); }
}

function harness({ signed, helper, matched = true, autoMatched = true, assetPath = video, serviceId = '', autoChannels = [], allowedChannels = ['whatsapp'], services = [{ id: treatment, name: 'Carillas dentales' }], servicesError = false, active = false } = {}) {
  const body = new Element('body'), calls = { signed: [], rpc: [], events: [], services: [], confirmations: [] };
  const h = { now: Date.now(), calls, matched, autoMatched, sign: signed, rpc: null, services, servicesError, confirm: () => true };
  let rule = { id: 'rule-one', revision: 1, tested_revision: 1, active_revision: null, draft: {
    title: 'Carillas', topics: ['carillas'], requests: ['video', 'foto'], exclude: [], channels: allowedChannels, service_id: serviceId, auto_channels: autoChannels, asset: assetPath, text: 'Te comparto un ejemplo autorizado.'
  } };
  if (active) { rule.active_revision = rule.revision; rule.active_version = clone(rule.draft); }
  const store = {
    list: async () => ({ data: [{ name: video.split('/')[1], metadata: { mimetype: 'video/mp4' } }, { name: photo.split('/')[1], metadata: { mimetype: 'image/png' } }, { name: audio.split('/')[1], metadata: { mimetype: 'audio/mp4' } }] }),
    createSignedUrl: async (path, seconds) => { calls.signed.push({ path, seconds }); return h.sign ? h.sign(path) : { data: { signedUrl: 'https://private.example.invalid/' + encodeURIComponent(path) } }; }
  };
  const window = {
    tenantId: clinic, miUsuario: { id: 'owner-one' }, SmylMediaContext: helper,
    confirm: message => { calls.confirmations.push(message); return h.confirm(message); }, dispatchEvent: event => calls.events.push(event.type),
    sb: {
      storage: { from: name => { assert.equal(name, 'smyl-assistant-media'); return store; } },
      from: table => ({ select: columns => {
        const query = { filters: [], eq(key, value) { query.filters.push([key, value]); return query; }, async order(column) {
          assert.deepEqual(query.filters[0], ['tenant_id', clinic]);
          if (table === 'smyl_services') { calls.services.push({ columns, filters: query.filters, order: column }); return h.servicesError ? { error: { message: 'Catálogo sin conexión.' } } : { data: clone(h.services) }; }
          return { data: [clone(rule)] };
        } };
        return query;
      } }),
      rpc: async (name, params) => {
        assert.equal(name, 'smyl_edit_media_rule'); calls.rpc.push(clone(params));
        if (h.rpc) return h.rpc(params);
        if (params.p_action === 'save') { rule.draft = clone(params.p_draft); rule.revision++; rule.tested_revision = null; }
        if (params.p_action === 'test') rule.tested_revision = rule.revision;
        if (params.p_action === 'activate') { rule.active_revision = rule.revision; rule.active_version = clone(rule.draft); }
        if (params.p_action === 'pause') { rule.active_revision = null; rule.active_version = null; }
        return { data: { rule: clone(rule), matched: h.matched, auto_matched: h.autoMatched } };
      }
    }
  };
  const document = { body, createElement: tag => new Element(tag), querySelector: selector => body.querySelector(selector) };
  class Option extends Element { constructor(title, value) { super('option'); this.textContent = title; this.value = value; } }
  class Clock extends Date { static now() { return h.now; } }
  vm.runInNewContext(source, { window, document, Option, File, Intl, Date: Clock, crypto: { randomUUID }, Event: class { constructor(type) { this.type = type; } } });
  h.window = window; h.body = body;
  h.open = async () => { await window.SmylMediaReplies.openEditor(); await flush(); return h; };
  h.dialog = () => body.querySelector('.media-rule-dialog');
  h.el = name => h.dialog().querySelector('[data-' + name + ']');
  h.input = (name, value) => { const target = h.el(name); target.value = value; h.dialog().oninput({ target }); };
  h.toggle = (name, channel, checked) => { const target = h.el(name).querySelector('input[data-' + (name === 'auto-channels' ? 'auto-channel' : 'rule-channel') + '="' + channel + '"]'); target.checked = checked; h.dialog().oninput({ target }); return target; };
  h.loaded = () => { const media = h.el('response-preview').querySelector('img,video,audio'); assert.ok(media); if (media.tagName === 'img') { media.complete = true; media.naturalWidth = 200; media.onload(); } else { media.readyState = 1; media.onloadedmetadata(); } return media; };
  h.close = () => window.SmylMediaReplies.closeEditor();
  return h;
}

test('the selected private file and exact message appear immediately without a test or activation', async () => {
  const h = await harness().open();
  assert.equal(h.calls.signed.length, 1);
  assert.deepEqual(h.calls.signed[0], { path: video, seconds: 600 });
  assert.match(h.el('response-preview').textContent, /Te comparto un ejemplo autorizado/);
  const media = h.loaded();
  assert.equal(media.tagName, 'video'); assert.equal(media.controls, true); assert.equal(media.playsInline, true); assert.equal(media.preload, 'metadata');
  assert.equal(h.el('activate').disabled, true, 'a previously tested server revision still requires a local explicit test');
  assert.match(h.el('example').value, /video de carillas/);
  assert.equal(h.calls.rpc.length, 0);
  await h.el('test').onclick();
  assert.equal(h.el('activate').disabled, false);
  assert.deepEqual(h.calls.rpc.map(call => call.p_action), ['test']);
  await h.el('activate').onclick();
  assert.deepEqual(h.calls.rpc.map(call => call.p_action), ['test', 'activate']);
  assert.ok(h.calls.events.includes('smyl:media-rules-changed')); h.close();
});

test('editing the text updates its preview safely and requires a new test before activation', async () => {
  const h = await harness().open(); const media = h.loaded(); media.paused = false; await h.el('test').onclick();
  h.input('text', '<img src=x onerror=alert(1)> Texto actualizado'); await flush();
  assert.equal(h.el('activate').disabled, true);
  assert.match(h.el('response-preview').textContent, /<img src=x onerror=alert\(1\)> Texto actualizado/);
  assert.equal(h.el('response-preview').querySelectorAll('img').length, 0, 'reply content is text, never inserted markup');
  assert.equal(h.calls.signed.length, 1, 'editing text reuses the scoped unexpired signature');
  assert.equal(h.el('response-preview').querySelector('video'), media, 'typing the message does not recreate the current media');
  assert.equal(media.paused, false, 'editing text does not interrupt playback of the same file');
  h.loaded(); await h.el('test').onclick();
  assert.deepEqual(h.calls.rpc.map(call => call.p_action), ['test', 'save', 'test']);
  assert.equal(h.el('activate').disabled, false); h.close();
});

test('audio previews have explicit playback controls and become ready on metadata', async () => {
  const h = await harness({ assetPath: audio }).open();
  const media = h.loaded(); assert.equal(media.tagName, 'audio'); assert.equal(media.controls, true); assert.equal(media.preload, 'metadata');
  await h.el('test').onclick(); assert.equal(h.el('activate').disabled, false); h.close();
});

test('an asset outside the current tenant library cannot be signed, tested or activated', async () => {
  const h = await harness({ assetPath: 'other-tenant/id~private.mp4' }).open();
  assert.equal(h.calls.signed.length, 0); await h.el('test').onclick(); await h.el('activate').onclick();
  assert.equal(h.calls.rpc.length, 0); assert.equal(h.el('activate').disabled, true); h.close();
});

test('failed signing or an invalid signed URL fails closed without testing or activation', async () => {
  for (const response of [{ error: { message: 'Sin acceso al archivo.' } }, { data: {} }, { data: { signedUrl: 'javascript:alert(1)' } }]) {
    const h = await harness({ signed: async () => response }).open();
    assert.equal(h.el('response-preview').querySelector('img,video,audio'), null);
    assert.equal(h.el('activate').disabled, true);
    await h.el('test').onclick(); await h.el('activate').onclick();
    assert.equal(h.calls.rpc.length, 0); assert.equal(h.el('response-preview-status').dataset.kind, 'error'); h.close();
  }
});

test('media load failure and expiry both block activation until the current preview is reloaded', async () => {
  const h = await harness().open(); const media = h.loaded(); await h.el('test').onclick();
  media.onerror(); assert.equal(h.el('activate').disabled, true);
  await h.el('activate').onclick(); assert.equal(h.calls.rpc.filter(call => call.p_action === 'activate').length, 0);
  await h.el('preview-refresh').onclick(); await flush(); h.loaded();
  assert.equal(h.el('activate').disabled, false);
  h.now += 600001;
  await h.el('activate').onclick();
  assert.equal(h.calls.rpc.filter(call => call.p_action === 'activate').length, 0);
  assert.match(h.el('status').textContent, /vista previa ya no está disponible/);
  await h.el('preview-refresh').onclick(); await flush(); h.loaded();
  await h.el('activate').onclick(); assert.equal(h.calls.rpc.at(-1).p_action, 'activate'); h.close();
});

test('a late signature cannot replace the newly selected file or enable its activation', async () => {
  const gate = deferred(); const h = await harness({ signed: path => path === video ? gate.promise : Promise.resolve({ data: { signedUrl: 'https://private.example.invalid/photo' } }) }).open();
  assert.equal(h.el('preview-refresh').disabled, true, 'a pending signature does not allow parallel reloads');
  h.input('assets', photo); await flush(); const image = h.loaded();
  assert.equal(h.el('preview-refresh').disabled, false);
  assert.match(h.el('example').value, /fotos de carillas/);
  assert.equal(image.tagName, 'img'); assert.equal(image.alt, 'sonrisa.png');
  gate.resolve({ data: { signedUrl: 'https://private.example.invalid/old-video' } }); await flush();
  assert.equal(h.el('response-preview').querySelector('video'), null);
  assert.equal(h.el('response-preview').querySelector('img'), image);
  assert.equal(h.el('activate').disabled, true); h.close();
});

test('format suggestions never overwrite a test question written by the person', async () => {
  const h = await harness().open(); h.loaded();
  h.input('example', 'Mi pregunta escrita personalmente');
  h.input('assets', photo); await flush(); h.loaded();
  assert.equal(h.el('example').value, 'Mi pregunta escrita personalmente');
  h.input('topics', 'otra cosa');
  assert.equal(h.el('example').value, 'Mi pregunta escrita personalmente'); h.close();
});

for (const scope of ['tenant', 'actor']) test(`changing ${scope} while signing discards the response and closes the private editor`, async () => {
  const gate = deferred(), h = await harness({ signed: () => gate.promise }).open();
  if (scope === 'tenant') h.window.tenantId = 'another-clinic'; else h.window.miUsuario = { id: 'another-owner' };
  gate.resolve({ data: { signedUrl: 'https://private.example.invalid/old-scope' } }); await flush();
  assert.equal(h.dialog(), null); assert.equal(h.calls.rpc.length, 0);
});

test('the optional previous message is combined by the shared helper while format uses the current request', async () => {
  const contexts = [], formats = [];
  const h = await harness({ helper: {
    requestText(message, previous) { contexts.push([message, previous]); return previous + '\n' + message; },
    matchesFormat(message, path, mime) { formats.push([message, path, mime]); return true; }
  } }).open(); h.loaded();
  h.input('previous', 'Quiero saber de carillas'); h.input('example', '¿Tienen un video?');
  await h.el('test').onclick();
  assert.deepEqual(contexts, [['¿Tienen un video?', 'Quiero saber de carillas']]);
  assert.deepEqual(formats, [['¿Tienen un video?', video, 'video/mp4']]);
  assert.equal(h.calls.rpc[0].p_message, 'Quiero saber de carillas\n¿Tienen un video?');
  h.input('previous', 'Ahora quiero otro tratamiento'); assert.equal(h.el('activate').disabled, true); h.close();
});

test('an omitted request or a mismatched format never reaches a mutation RPC', async () => {
  for (const helper of [{ requestText: () => '' }, { requestText: message => message, matchesFormat: () => false }]) {
    const h = await harness({ helper }).open(); h.loaded();
    h.input('title', 'Nuevo título sin guardar'); await flush(); h.loaded();
    await h.el('test').onclick(); assert.equal(h.calls.rpc.length, 0);
    assert.equal(h.el('activate').disabled, true); h.close();
  }
});

test('an unmatched test and a test whose selection changed cannot enable activation', async () => {
  const unmatched = await harness({ matched: false }).open(); unmatched.loaded(); await unmatched.el('test').onclick();
  assert.equal(unmatched.el('activate').disabled, true); assert.match(unmatched.el('preview').textContent, /Sin sugerencia/); unmatched.close();
  const h = await harness().open(); h.loaded(); const gate = deferred();
  h.rpc = () => gate.promise;
  const pending = h.el('test').onclick(); await flush();
  h.input('assets', photo); await flush(); h.loaded();
  gate.resolve({ data: { matched: true, rule: { id: 'rule-one', revision: 1, tested_revision: 1, draft: { title: 'Carillas', asset: video, text: 'Old reply' } } } });
  await pending; assert.equal(h.el('activate').disabled, true);
  assert.match(h.el('status').textContent, /respuesta cambió|prueba cambió/i); h.close();
});

test('edits made while a draft save is pending remain unsaved and cannot inherit its test', async () => {
  const h = await harness().open(); h.loaded(); h.input('text', 'First pending edit');
  const gate = deferred(); h.rpc = () => gate.promise;
  const pending = h.el('test').onclick(); await flush();
  assert.equal(h.calls.rpc[0].p_action, 'save');
  h.input('text', 'Newer edit while saving');
  gate.resolve({ data: { rule: { id: 'rule-one', revision: 2, tested_revision: null, draft: { title: 'Carillas', asset: video, text: 'First pending edit' } } } });
  await pending;
  assert.equal(h.el('text').value, 'Newer edit while saving');
  assert.equal(h.el('activate').disabled, true); assert.equal(h.calls.rpc.length, 1);
  assert.match(h.el('status').textContent, /cambió durante el guardado/); h.close();
});

test('automatic delivery saves the selected treatment and channels and requires a detailed confirmation', async () => {
  const h = await harness({ allowedChannels: ['whatsapp', 'instagram'] }).open(); h.loaded();
  assert.deepEqual(h.calls.services, [{ columns: 'id,name', filters: [['tenant_id', clinic], ['active', true]], order: 'name' }]);
  assert.equal(h.el('service').value, '');
  assert.equal(h.el('auto-channels').querySelectorAll('input').some(input => input.checked), false);
  h.input('service', treatment); h.toggle('auto-channels', 'whatsapp', true);
  h.input('previous', 'Quiero saber de carillas'); h.input('example', '¿Tienen un video?');
  await h.el('test').onclick();
  assert.deepEqual(h.calls.rpc.map(call => call.p_action), ['save', 'test']);
  const draft = h.calls.rpc[0].p_draft;
  assert.equal(draft.service_id, treatment); assert.deepEqual(draft.auto_channels, ['whatsapp']);
  assert.deepEqual(draft.channels, ['whatsapp', 'instagram']);
  assert.equal(h.calls.rpc[1].p_message, 'Quiero saber de carillas\n¿Tienen un video?');
  assert.equal(h.calls.rpc[1].p_channel, 'whatsapp');
  assert.equal(h.el('activate').disabled, false);
  assert.equal(h.calls.confirmations.length, 0, 'a private test does not confirm or activate automatic delivery');
  await h.el('activate').onclick();
  assert.equal(h.calls.confirmations.length, 1);
  assert.match(h.calls.confirmations[0], /Archivo: ejemplo\.mp4/);
  assert.match(h.calls.confirmations[0], /Tratamiento: Carillas dentales/);
  assert.match(h.calls.confirmations[0], /Canales automáticos: WhatsApp\n/);
  assert.match(h.calls.confirmations[0], /sin intervención del equipo/);
  assert.match(h.calls.confirmations[0], /WhatsApp incluye el mensaje\. Instagram y Messenger reciben solo el archivo/);
  assert.deepEqual(h.calls.rpc.at(-1).p_draft, { auto_confirmed: true, service_id: treatment, auto_channels: ['whatsapp'], asset: video });
  assert.match(h.el('active-mode').textContent, /Envío automático: WhatsApp\. Sugerencia al equipo: Instagram/);
  assert.ok(!h.calls.rpc.some(call => /send|message|deliver/i.test(call.p_action))); h.close();
});

test('old manual rules remain manual and activation sends no automatic acknowledgement', async () => {
  const h = await harness().open(); h.loaded();
  h.input('text', 'Sugerencia manual actualizada'); await h.el('test').onclick();
  assert.equal(h.calls.rpc[0].p_draft.service_id, ''); assert.deepEqual(h.calls.rpc[0].p_draft.auto_channels, []);
  await h.el('activate').onclick();
  assert.equal(h.calls.confirmations.length, 0);
  assert.equal(h.calls.rpc.at(-1).p_draft, undefined);
  assert.match(h.el('active-mode').textContent, /Sugerencia al equipo/); h.close();
});

test('automatic delivery cannot activate unless the server confirms both the rule and its automatic match', async () => {
  for (const response of [{ matched: true, autoMatched: false }, { matched: true, autoMatched: undefined }, { matched: false, autoMatched: true }]) {
    const h = await harness({ serviceId: treatment, autoChannels: ['whatsapp'] }).open(); h.loaded();
    h.matched = response.matched; h.autoMatched = response.autoMatched;
    await h.el('test').onclick();
    assert.equal(h.el('activate').disabled, true);
    await h.el('activate').onclick();
    assert.equal(h.calls.rpc.filter(call => call.p_action === 'activate').length, 0);
    assert.equal(h.calls.confirmations.length, 0); h.close();
  }
});

test('automatic delivery requires an active treatment from this clinic and a photo or video', async () => {
  for (const serviceId of ['', 'not-a-uuid', '55555555-5555-4555-8555-555555555555']) {
    const h = await harness({ serviceId, autoChannels: ['whatsapp'] }).open(); h.loaded();
    await h.el('test').onclick(); assert.equal(h.calls.rpc.length, 0);
    assert.equal(h.el('activate').disabled, true); assert.match(h.el('status').textContent, /tratamiento activo/); h.close();
  }
  const h = await harness({ serviceId: treatment, autoChannels: ['whatsapp'], assetPath: audio }).open(); h.loaded();
  await h.el('test').onclick(); assert.equal(h.calls.rpc.length, 0);
  assert.match(h.el('status').textContent, /solo admite fotos o videos/);
  h.toggle('auto-channels', 'whatsapp', false); await h.el('test').onclick();
  assert.equal(h.el('activate').disabled, false, 'audio remains available as a manual suggestion'); h.close();
});

test('a catalog failure preserves manual suggestions, blocks automation and allows an explicit refresh', async () => {
  const h = await harness({ servicesError: true }).open(); h.loaded();
  assert.match(h.el('service-status').textContent, /sugerencias manuales siguen disponibles/);
  await h.el('test').onclick(); assert.equal(h.el('activate').disabled, false);
  h.input('service', treatment); h.toggle('auto-channels', 'whatsapp', true);
  const previousCalls = h.calls.rpc.length;
  await h.el('test').onclick(); assert.equal(h.calls.rpc.length, previousCalls);
  assert.match(h.el('status').textContent, /No se pudieron comprobar/);
  h.servicesError = false; await h.el('services-refresh').onclick();
  assert.match(h.el('service-status').textContent, /tratamientos activos/);
  await h.el('test').onclick(); assert.equal(h.el('activate').disabled, false); h.close();
});

test('automatic channels remain a subset of enabled channels and a manual-only test channel is rejected', async () => {
  const h = await harness({ allowedChannels: ['whatsapp', 'instagram'], serviceId: treatment, autoChannels: ['whatsapp', 'instagram'] }).open(); h.loaded();
  h.toggle('channels', 'instagram', false);
  const instagramAuto = h.el('auto-channels').querySelector('[data-auto-channel="instagram"]');
  assert.equal(instagramAuto.checked, false); assert.equal(instagramAuto.disabled, true);
  await h.el('test').onclick(); assert.deepEqual(h.calls.rpc[0].p_draft.auto_channels, ['whatsapp']);
  h.input('channel', 'messenger'); const count = h.calls.rpc.length;
  await h.el('test').onclick(); assert.equal(h.calls.rpc.length, count);
  assert.match(h.el('status').textContent, /uno de los canales/);
  assert.equal(h.el('activate').disabled, true); h.close();
});

test('cancelling automatic confirmation or changing actor during confirmation does not activate', async () => {
  for (const changeActor of [false, true]) {
    const h = await harness({ serviceId: treatment, autoChannels: ['whatsapp'] }).open(); h.loaded(); await h.el('test').onclick();
    h.confirm = () => { if (changeActor) h.window.miUsuario = { id: 'other-actor' }; return changeActor; };
    await h.el('activate').onclick();
    assert.equal(h.calls.rpc.filter(call => call.p_action === 'activate').length, 0);
    if (changeActor) assert.equal(h.dialog(), null); else { assert.equal(h.el('activate').disabled, false); h.close(); }
  }
});

test('a backend that drops new automation fields cannot report a saved or activatable automatic draft', async () => {
  const h = await harness().open(); h.loaded();
  h.input('service', treatment); h.toggle('auto-channels', 'whatsapp', true);
  h.rpc = async params => ({ data: { rule: { id: 'rule-one', revision: 2, tested_revision: 2, draft: { ...params.p_draft, service_id: undefined, auto_channels: undefined } }, matched: true } });
  await h.el('test').onclick();
  assert.equal(h.calls.rpc.length, 1); assert.equal(h.calls.rpc[0].p_action, 'save');
  assert.match(h.el('status').textContent, /servidor no conservó/);
  assert.equal(h.el('service').value, treatment);
  assert.equal(h.el('auto-channels').querySelector('[data-auto-channel="whatsapp"]').checked, true);
  assert.equal(h.el('activate').disabled, true); h.close();
});

test('an active automatic rule displays its channel mode and can be paused without sending anything', async () => {
  const h = await harness({ active: true, allowedChannels: ['whatsapp', 'instagram'], serviceId: treatment, autoChannels: ['instagram'] }).open(); h.loaded();
  assert.match(h.el('active-mode').textContent, /Envío automático: Instagram\. Sugerencia al equipo: WhatsApp/);
  assert.equal(h.el('pause').hidden, false);
  await h.el('pause').onclick(); assert.deepEqual(h.calls.rpc.map(call => call.p_action), ['pause']);
  assert.equal(h.el('pause').hidden, true); assert.match(h.el('status').textContent, /No habrá sugerencias ni envíos automáticos/); h.close();
});

test('the automatic acknowledgement preserves the exact saved channel order', async () => {
  const h = await harness({ serviceId: treatment, allowedChannels: ['instagram', 'whatsapp'], autoChannels: ['instagram', 'whatsapp'] }).open(); h.loaded();
  await h.el('test').onclick(); await h.el('activate').onclick();
  assert.deepEqual(h.calls.rpc.at(-1).p_draft.auto_channels, ['instagram', 'whatsapp']);
  assert.equal(h.calls.rpc.at(-1).p_action, 'activate'); h.close();
});

test('choosing a treatment seeds an empty topic and a contextual example without replacing a personal question', async () => {
  const h = await harness().open(); h.loaded();
  h.input('topics', ''); h.input('service', treatment);
  assert.equal(h.el('topics').value, 'Carillas dentales');
  assert.match(h.el('example').value, /video de Carillas dentales/);
  h.input('example', 'Mi consulta original'); h.input('service', '');
  assert.equal(h.el('example').value, 'Mi consulta original');
  assert.equal(h.el('topics').value, 'Carillas dentales'); h.close();
});

test('la galería exige consentimiento del caso, lo verifica al publicar y lo invalida al cambiar archivo', async () => {
  const h = await harness({ serviceId:treatment, autoChannels:['whatsapp'] }).open();
  h.input('gallery','results'); h.input('gallery-origin','case'); await flush(); h.loaded();
  await h.el('test').onclick();
  assert.equal(h.calls.rpc.length,0); assert.match(h.el('status').textContent,/autorización/);
  const consent=h.el('gallery-consent');consent.checked=true;h.dialog().oninput({target:consent});
  await flush(); h.loaded(); h.input('example','¿Tienen un video de carillas?');
  await h.el('test').onclick();
  assert.deepEqual(h.calls.rpc[0].p_draft.gallery,{category:'results',origin:'case',consent:true});
  await h.el('activate').onclick();
  assert.deepEqual(h.calls.rpc.at(-1).p_draft.gallery,h.calls.rpc[0].p_draft.gallery);
  assert.equal(h.calls.rpc.at(-1).p_action,'activate');
  assert.match(h.calls.confirmations[0],/Caso real autorizado/);
  h.input('assets',photo); assert.equal(consent.checked,false);h.close();
});
