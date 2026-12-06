import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8');

// Carga sw.js en un entorno simulado y devuelve una función que dispara un «fetch» de navegación.
function load({ fetchImpl, cacheEntries = {} }) {
  const listeners = {};
  const store = new Map(Object.entries(cacheEntries));
  const caches = {
    open: async () => ({ put: async (req, res) => { store.set(typeof req === 'string' ? req : req.url, res); }, add: async () => {} }),
    match: async (req, opts) => {
      const url = typeof req === 'string' ? req : req.url;
      const key = (u) => (opts && opts.ignoreSearch ? u.split('?')[0] : u);
      for (const [k, v] of store) if (key(k) === key(url) || key(k) === key(new URL(url, 'https://app.smyldesign.ai').href)) return v;
      return undefined;
    },
    keys: async () => [], delete: async () => true
  };
  const sandbox = {
    self: { addEventListener: (n, f) => { listeners[n] = f; }, registration: { scope: 'https://app.smyldesign.ai/' }, location: new URL('https://app.smyldesign.ai/sw.js'), skipWaiting() {}, clients: { claim() {} } },
    caches, fetch: fetchImpl, Response, Request, URL, Promise, setTimeout, clearTimeout, console: { log() {}, warn() {} }
  };
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox);
  return async (path, accept = 'text/html') => {
    const request = new Request('https://app.smyldesign.ai' + path, { headers: { accept } });
    let out; let called = false;
    await listeners.fetch({ request, respondWith: (p) => { called = true; out = p; } });
    assert.ok(called, 'el service worker debe responder a la navegación');
    return out;
  };
}

test('sin red y sin copia guardada se muestra la página de «sin conexión», nunca una respuesta nula', async () => {
  const navigate = load({ fetchImpl: async () => { throw new TypeError('Failed to fetch'); } });
  const response = await navigate('/app.html');
  assert.ok(response instanceof Response, 'debe ser una Response (antes: undefined → «Returned response is null»)');
  assert.equal(response.status, 503);
  assert.match(await response.text(), /No pudimos abrir SMYL/);
});

test('sin red se entrega la copia guardada de app.html, incluso si la dirección trae parámetros', async () => {
  const shell = new Response('<html>app guardada</html>', { status: 200 });
  const navigate = load({ fetchImpl: async () => { throw new TypeError('Failed to fetch'); }, cacheEntries: { 'https://app.smyldesign.ai/app.html': shell } });
  const response = await navigate('/app.html?recovery=1');
  assert.equal(await response.text(), '<html>app guardada</html>');
});

test('si la red tarda demasiado (datos móviles lentos) se usa la copia guardada', async () => {
  const shell = new Response('<html>copia</html>', { status: 200 });
  const never = () => new Promise(() => {});
  const timers = [];
  const navigate = load({ fetchImpl: never, cacheEntries: { 'https://app.smyldesign.ai/app.html': shell } });
  const pending = navigate('/app.html');
  const response = await Promise.race([pending, new Promise((r) => setTimeout(() => r('colgado'), 9000))]);
  assert.notEqual(response, 'colgado', 'no debe quedarse esperando para siempre');
  assert.equal(await response.text(), '<html>copia</html>');
});

test('un error 5xx del servidor no se guarda ni reemplaza la copia buena', async () => {
  const shell = new Response('<html>buena</html>', { status: 200 });
  const navigate = load({ fetchImpl: async () => new Response('error', { status: 503 }), cacheEntries: { 'https://app.smyldesign.ai/app.html': shell } });
  const response = await navigate('/app.html');
  assert.equal(await response.text(), '<html>buena</html>');
});

test('sw.js y su copia móvil son idénticos', () => {
  assert.equal(fs.readFileSync(new URL('../mobile/www/sw.js', import.meta.url), 'utf8'), source);
});
