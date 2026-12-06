import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { File } from 'node:buffer';

const source = readFileSync(new URL('../smyl-media-replies.js', import.meta.url), 'utf8');
const clinic = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
const asset = clinic + '/33333333-3333-4333-8333-333333333333~sonrisa.mp4';
const flush = () => new Promise(resolve => setImmediate(resolve));

// Minimal DOM test adapter. All list, upload, authorization and async behavior
// below runs the real library; no browser or external requests are involved.
class Element {
  constructor(tag = 'div') {
    this.tagName = tag.toLowerCase(); this.children = []; this.attributes = {}; this.dataset = {};
    this.className = ''; this.value = ''; this.disabled = false; this.hidden = false; this._text = '';
    this.classList = { add: name => { this.className += ' ' + name; } };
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
      stack.at(-1).append(element);
      if (!voids.has(tag)) stack.push(element);
    }
  }
  append(...nodes) { for (let child of nodes) { if (typeof child === 'string') { const node = new Element('text'); node.textContent = child; child = node; } child.parentNode = this; this.children.push(child); } }
  replaceChildren(...nodes) { this.children = []; this._text = ''; this.append(...nodes); }
  setAttribute(name, value) {
    this.attributes[name] = String(value);
    if (name === 'class') this.className = String(value);
    if (name === 'disabled') this.disabled = true;
    if (name === 'hidden') this.hidden = true;
    if (name.startsWith('data-')) this.dataset[name.slice(5).replace(/-([a-z])/g, (_, char) => char.toUpperCase())] = String(value);
  }
  getAttribute(name) { return this.attributes[name] ?? null; }
  removeAttribute(name) { delete this.attributes[name]; }
  matches(selector) {
    return selector.split(',').some(part => {
      part = part.trim();
      const not = part.match(/:not\(([^)]+)\)/);
      if (not && this.matches(not[1])) return false;
      part = part.replace(/:not\([^)]+\)/g, '');
      const tag = part.match(/^[a-z]+/i)?.[0]; if (tag && tag !== this.tagName) return false;
      const cls = part.match(/\.([\w-]+)/)?.[1]; if (cls && !this.className.split(/\s+/).includes(cls)) return false;
      for (const attr of part.matchAll(/\[([\w-]+)(?:="?([^\]"']+)"?)?\]/g)) {
        if (!(attr[1] in this.attributes)) return false;
        if (attr[2] !== undefined && this.attributes[attr[1]] !== attr[2]) return false;
      }
      return true;
    });
  }
  querySelectorAll(selector) {
    if (selector.includes(' ')) {
      const [first, ...rest] = selector.split(/\s+/);
      return this.querySelectorAll(first).flatMap(child => child.querySelectorAll(rest.join(' ')));
    }
    return this.children.flatMap(child => [...(child.matches(selector) ? [child] : []), ...child.querySelectorAll(selector)]);
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  get options() { return this.children.filter(child => child.tagName === 'option'); }
  add(child) { this.append(child); }
  focus() {}
  pause() {}
  load() {}
  showModal() { this.open = true; }
  close() { this.open = false; this.onclose?.(); }
  remove() { if (this.parentNode) this.parentNode.children = this.parentNode.children.filter(child => child !== this); }
}

function harness({ user = clinic, files = [{ name: asset.split('/')[1], metadata: { mimetype: 'video/mp4', size: 1234 } }], rules = [] } = {}) {
  const body = new Element('body'), host = new Element('section'); body.append(host);
  const calls = { list: [], upload: [], signed: [], rules: [] }, handlers = new Map();
  const h = { files, rules, calls, body, host, listOverride: null, signedOverride: null, failUpload: '' };
  const store = {
    list: async (prefix, options) => { calls.list.push([prefix, options]); return h.listOverride ? h.listOverride(prefix, options) : { data: h.files.slice(options.offset, options.offset + options.limit) }; },
    upload: async (path, file, options) => {
      calls.upload.push({ path, file, options });
      if (h.failUpload === file.name) return { error: { message: 'Carga interrumpida.' } };
      h.files.push({ name: path.split('/')[1], metadata: { mimetype: file.type, size: file.size } });
      return { data: { path } };
    },
    createSignedUrl: async (path, expires) => { calls.signed.push([path, expires]); return h.signedOverride ? h.signedOverride() : { data: { signedUrl: 'https://private.invalid/temporary' } }; }
  };
  const sb = {
    auth: { getUser: async () => ({ data: { user: { id: user } } }) },
    storage: { from: bucket => { assert.equal(bucket, 'smyl-assistant-media'); return store; } },
    from: table => ({ select: () => ({ eq: (_, tenant) => ({ order: async () => { calls.rules.push({ table, tenant }); return { data: h.rules }; } }) }) })
  };
  const window = {
    sb, tenantId: clinic,
    addEventListener: (name, callback) => { if (!handlers.has(name)) handlers.set(name, new Set()); handlers.get(name).add(callback); },
    removeEventListener: (name, callback) => handlers.get(name)?.delete(callback),
    dispatchEvent: event => { for (const callback of handlers.get(event.type) || []) callback(event); },
    confirm: () => true
  };
  const document = { body, createElement: tag => new Element(tag), querySelector: selector => body.querySelector(selector) };
  class Option extends Element { constructor(title, value) { super('option'); this.textContent = title; this.value = value; } }
  vm.runInNewContext(source, { window, document, Option, File, Intl, crypto: { randomUUID }, Event: class { constructor(type) { this.type = type; } } });
  const api = window.SmylMediaReplies.mountLibrary(host);
  return Object.assign(h, { window, api, el: name => host.querySelector('[data-library-' + name + ']') });
}

test('la biblioteca lista solo formatos admitidos, pagina y muestra uso activo o borrador sin publicar nada', async () => {
  const files = Array.from({ length: 100 }, (_, i) => ({ name: 'id~foto-' + i + '.png', metadata: { mimetype: 'image/png', size: 100 } }));
  files.push({ name: asset.split('/')[1], metadata: { mimetype: 'video/mp4', size: 4567 } }, { name: 'carpeta', metadata: null }, { name: 'id~privado.pdf', metadata: { mimetype: 'application/pdf' } });
  const h = harness({ files, rules: [{ id: 'rule', draft: { title: 'Ejemplos', asset }, active_version: { title: 'Ejemplos', asset } }] });
  await flush();
  assert.equal(h.calls.list.length, 2);
  assert.equal(h.calls.rules[0].tenant, clinic);
  assert.equal(h.el('list').children.length, 101);
  h.el('search').value = 'sonrisa'; h.el('search').oninput();
  assert.equal(h.el('list').children.length, 1);
  assert.match(h.el('list').textContent, /1 respuesta vinculada/);
  h.el('list').children[0].onclick();
  assert.match(h.el('detail').textContent, /Sugerencia al equipo.*Regla activa/);
  assert.match(h.el('detail').textContent, /una persona revisa y envía/);
  assert.equal(h.calls.signed.length, 0, 'ningún archivo se abre automáticamente');
  h.api.dispose();
});

test('las cargas usan UUID y dos guiones, conservan los guiones del título y conviven con claves anteriores', async () => {
  const h = harness(); await flush();
  h.el('upload').files = [
    new File(['foto'], 'carillas--antes-1.png', { type: 'image/png' }),
    new File(['video'], 'diseño--carillas-2.mp4', { type: 'video/mp4' })
  ];
  await h.el('upload').onchange();
  assert.equal(h.calls.upload.length, 2);
  for (const [i, name] of ['carillas--antes-1.png', 'diseno--carillas-2.mp4'].entries()) {
    const { path } = h.calls.upload[i];
    assert.ok(path.startsWith(clinic + '/'));
    const key = path.split('/')[1];
    assert.match(key, /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}--/);
    assert.equal(key.slice(38), name);
    assert.ok(h.el('list').textContent.includes(name));
    assert.ok(!h.el('list').textContent.includes(key.slice(0, 36)));
  }
  assert.match(h.el('detail').textContent, /diseno--carillas-2\.mp4/);
  assert.match(h.el('list').textContent, /sonrisa\.mp4/);
  assert.doesNotMatch(h.el('list').textContent, /33333333-3333|~/);
  await h.el('detail').querySelector('.assistant-library-preview button').onclick();
  assert.deepEqual(h.calls.signed, [[h.calls.upload[1].path, 600]]);
  h.api.dispose();
});

test('sin propietario no consulta archivos o reglas ni habilita cargas', async () => {
  const h = harness({ user: other }); await flush();
  assert.match(h.el('status').textContent, /Solo el propietario/);
  assert.equal(h.calls.list.length, 0); assert.equal(h.calls.rules.length, 0);
  assert.equal(h.el('upload').disabled, true);
  h.api.dispose();
});

test('abrir un video obtiene un enlace temporal y descarta el resultado si cambia la clínica', async () => {
  const h = harness(); await flush();
  let release; h.signedOverride = () => new Promise(resolve => { release = resolve; });
  const open = h.el('detail').querySelector('.assistant-library-preview button').onclick();
  await flush(); assert.deepEqual(h.calls.signed, [[asset, 600]]);
  h.window.tenantId = other; release({ data: { signedUrl: 'https://private.invalid/temporary' } }); await open;
  assert.equal(h.el('detail').querySelector('video'), null);
  h.api.dispose();
});

test('la carga valida todo el lote antes de escribir y conserva éxitos parciales sin activar reglas', async () => {
  const h = harness(); await flush();
  h.el('upload').files = [new File(['demo'], 'permitida.png', { type: 'image/png' }), new File(['demo'], 'no.pdf', { type: 'application/pdf' })];
  await h.el('upload').onchange();
  assert.equal(h.calls.upload.length, 0); assert.match(h.el('status').textContent, /Revisa el formato/);
  h.failUpload = 'segundo.mp4';
  h.el('upload').files = [new File(['demo'], 'primero.png', { type: 'image/png' }), new File(['demo'], 'segundo.mp4', { type: 'video/mp4' })];
  await h.el('upload').onchange();
  assert.equal(h.calls.upload.length, 2); assert.equal(h.calls.upload[0].options.upsert, false);
  assert.ok(h.calls.upload.every(call => call.path.startsWith(clinic + '/')));
  assert.match(h.el('status').textContent, /1 archivo guardado.*Carga interrumpida/);
  assert.match(h.el('list').textContent, /primero.png/);
  assert.equal(h.rules.length, 0);
  h.api.dispose();
});

test('descarta lecturas tardías al cambiar de clínica y dispose elimina controles y eventos', async () => {
  const h = harness(); await flush();
  let release; h.listOverride = () => new Promise(resolve => { release = resolve; });
  const refresh = h.api.refresh(); await flush(); h.window.tenantId = other;
  release({ data: [{ name: 'id~otro.png', metadata: { mimetype: 'image/png' } }] }); await refresh;
  assert.match(h.el('status').textContent, /clínica cambió/);
  assert.equal(h.el('list').children.length, 0);
  h.api.dispose(); assert.equal(h.host.children.length, 0);
  h.window.dispatchEvent({ type: 'smyl:assistant-library-changed' }); await flush();
  assert.equal(h.host.children.length, 0);
});

test('abrir una respuesta desde el material mantiene su revisión y crear otra preselecciona el archivo', async () => {
  const rule = { id: 'rule-demo', revision: 2, draft: { title: 'Ejemplos', asset, topics: ['carillas'], requests: ['fotos'], exclude: [], channels: ['whatsapp'], text: 'Ejemplo aprobado.' }, active_version: { asset } };
  const h = harness({ rules: [rule] }); await flush();
  h.el('detail').querySelector('.assistant-library-rule button').onclick(); await flush();
  let dialog = h.body.querySelector('.media-rule-dialog');
  assert.equal(dialog.querySelector('[data-rules]').value, 'rule-demo');
  assert.equal(dialog.querySelector('[data-assets]').value, asset);
  dialog.close(); await flush();
  h.el('detail').querySelector('.assistant-library-create').onclick(); await flush();
  dialog = h.body.querySelector('.media-rule-dialog');
  assert.notEqual(dialog.querySelector('[data-rules]').value, 'rule-demo');
  assert.equal(dialog.querySelector('[data-assets]').value, asset);
  assert.match(dialog.querySelector('[data-status]').textContent, /Define cuándo sugerirlo/);
  assert.equal(dialog.querySelector('[data-activate]').disabled, true);
  dialog.close(); h.api.dispose();
});

test('un cambio de actor en la misma clínica invalida la vista privada pendiente', async () => {
  const h = harness(); await flush();
  let release; h.signedOverride = () => new Promise(resolve => { release = resolve; });
  const pending = h.el('detail').querySelector('.assistant-library-preview button').onclick();
  await flush();
  h.window.miUsuario = { id: other };
  release({ data: { signedUrl: 'https://private.invalid/previous-owner' } }); await pending;
  assert.equal(h.el('detail').querySelector('video'), null);
  h.api.dispose();
});

test('el cierre de alcance elimina el diálogo y descarta sus lecturas tardías', async () => {
  const h = harness(); await flush();
  let release; h.listOverride = () => new Promise(resolve => { release = resolve; });
  const pending = h.window.SmylMediaReplies.openEditor({ assetPath: asset });
  await flush();
  assert.ok(h.body.querySelector('.media-rule-dialog'));
  h.window.miUsuario = { id: other };
  h.window.SmylMediaReplies.closeEditor();
  assert.equal(h.body.querySelector('.media-rule-dialog'), null);
  release({ data: h.files }); await pending;
  assert.equal(h.body.querySelector('.media-rule-dialog'), null);
  h.api.dispose();
});

test('el mismo archivo distingue una regla automática por canal de otra sugerencia manual sin activar nada', async () => {
  const h = harness({ rules: [
    { id: 'auto', revision: 2, active_revision: 1, draft: { title: 'Carillas pendientes', asset, auto_channels: [] }, active_version: { title: 'Carillas automáticas', asset, channels: ['whatsapp', 'instagram'], auto_channels: ['whatsapp'] } },
    { id: 'manual', revision: 1, active_revision: 1, draft: { title: 'Ejemplos manuales', asset }, active_version: { title: 'Ejemplos manuales', asset, channels: ['instagram'], auto_channels: [] } }
  ] });
  await flush();
  const detail = h.el('detail').textContent;
  assert.match(detail, /Carillas automáticasEnvío automático: WhatsApp\. Sugerencia al equipo: Instagram\. Con cambios en borrador/);
  assert.match(detail, /Ejemplos manualesSugerencia al equipo.*Regla activa/);
  assert.equal(h.el('list').children.length, 1);
  assert.match(h.el('list').textContent, /2 respuestas vinculadas/);
  assert.equal(h.calls.upload.length, 0); assert.equal(h.calls.signed.length, 0); h.api.dispose();
});

test('las galerías muestran solo materiales activos, agrupan por tratamiento y conservan la biblioteca y los cuidados', async () => {
  const service = '55555555-5555-4555-8555-555555555555';
  const active = { title: 'Ejemplo', asset, service_id: service, channels: ['whatsapp'], auto_channels: ['whatsapp'], gallery: {category:'procedure',origin:'educational',consent:false} };
  const files = [ { name: asset.split('/')[1], metadata: { mimetype: 'video/mp4', size: 1234 } }, {name:'id~otro.png',metadata:{mimetype:'image/png'}} ];
  const rules = [{id:'a',draft:active,active_version:active}, {id:'b',draft:{...active,asset:clinic+'/id~otro.png'}}, {id:'c',draft:active,active_version:{...active,asset:clinic+'/id~otro.png',private_trial:{}}}];
  const h = harness({files,rules});
  const original=h.window.sb.from;
  h.window.sb.from=table=>table==='smyl_services'?{select:()=>({eq:()=>({eq:()=>({order:async()=>({data:[{id:service,name:'Carillas',active:true}]})})})})}:original(table);
  let mounted=false, updated=false, disposed=false;
  h.window.SmylAftercare={mountSettings(host,options){
    assert.equal(host,h.el('aftercare'));assert.equal(options.services[0].id,service);
    assert.equal(options.files.length,2);assert.equal(options.current(),true); mounted=true;
    return {update(){updated=true;},dispose(){disposed=true;}};
  }};
  await flush();assert.equal(mounted,true);
  const filters=h.el('galleries').querySelectorAll('button');
  assert.equal(filters.length,2);
  assert.match(filters[1].textContent,/Carillas · 1/);
  filters[1].onclick();assert.equal(h.el('list').children.length,1);
  assert.match(h.el('list').textContent,/Procedimiento/);
  assert.equal(h.calls.signed.length,0);
  filters[0].onclick();assert.equal(h.el('list').children.length,2);
  await h.api.refresh();assert.equal(updated,true);
  h.api.dispose();assert.equal(disposed,true);
});
