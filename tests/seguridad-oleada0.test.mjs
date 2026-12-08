// Oleada 0 de la auditoría: arreglos pequeños de seguridad. Pruebas por fuente + lógica ejecutada donde se puede.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const read = (f) => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');

test('secure-clinical-file exige el permiso de subida del bucket antes de firmar', () => {
  const src = read('supabase/functions/secure-clinical-file/index.ts');
  assert.match(src, /'smyl-clinical-files': 'clinical\.write'/);
  assert.match(src, /'smyl-radiographs': 'clinical\.write'/);
  assert.match(src, /'smyl-cloud': 'cloud\.upload'/);
  const i = src.indexOf('requirePermission(auth, CORS, neededPermission)');
  assert.ok(i > 0, 'llama a requirePermission');
  assert.equal(read('docs/bundles/secure-clinical-file.single-file.ts').includes('requirePermission(auth, CORS, neededPermission)'), true);
});

test('el asistente público usa la IP del borde, falla cerrado y limita conversaciones nuevas', () => {
  const src = read('supabase/functions/public-profile-assistant/index.ts');
  assert.match(src, /ipDelRequest\(req\)/);
  assert.doesNotMatch(src, /req\.headers\.get\("x-forwarded-for"\)/);
  assert.match(src, /if \(rate\.error\)[^\n]*503/);
  assert.match(src, /"assistant-new:"/);
  assert.ok(src.indexOf('"assistant-new:"') < src.indexOf('.from("smyl_public_assistant_conversations")\n      .insert'));
});

test('claude y guardar-lead-prospecto aplican tope por clínica por hora', () => {
  const limits = read('supabase/functions/_shared/limits.ts');
  assert.match(limits, /export async function checkLimitClinicaPorHora/);
  const claude = read('supabase/functions/claude/index.ts');
  assert.ok((claude.match(/checkLimitClinicaPorHora\(tenantEfectivo, CORS\)/g) || []).length >= 2);
  const lead = read('supabase/functions/guardar-lead-prospecto/index.ts');
  assert.match(lead, /prefijo: "lead-clinica"/);
  for (const f of ['claude', 'guardar-lead-prospecto']) {
    assert.match(read(`docs/bundles/${f}.single-file.ts`), /checkLimitClinicaPorHora/, f);
  }
});

function cargarSaneadores() {
  const src = read('supabase/functions/guardar-lead-prospecto/index.ts');
  const ini = src.indexOf('const DATA_IMAGEN_RE');
  const fin = src.indexOf('function validarFila');
  const ts = 'const SB_URL = "https://abc.supabase.co";\n' + src.slice(ini, fin);
  const js = ts.replace(/\(valor: string\)|\(v: string\)/g, '(valor)').replace(/: (string|unknown|boolean|number|Record<string, unknown>)/g, '').replace(/ as Record<string, unknown>/g, '').replace(/catch \{/g, 'catch (_e) {')
    .replace(/function fotoValida\(valor\)/, 'function fotoValida(valor)');
  const ctx = { URL, console }; vm.createContext(ctx);
  vm.runInContext(js + '\nthis.fotoValida=fotoValida;this.sanear=sanear;this.sanearDiagnostico=sanearDiagnostico;', ctx);
  return ctx;
}

test('fotoValida solo acepta imágenes embebidas o Storage del propio proyecto', () => {
  const { fotoValida } = cargarSaneadores();
  assert.equal(fotoValida(''), true);
  assert.equal(fotoValida('data:image/jpeg;base64,AAAA'), true);
  assert.equal(fotoValida('https://abc.supabase.co/storage/v1/object/sign/camila-fotos/x.jpg?token=1'), true);
  assert.equal(fotoValida('https://evil.example/storage/v1/object/sign/camila-fotos/x.jpg?token=1'), false);
  assert.equal(fotoValida('https://abc.supabase.co.evil.example/storage/v1/x'), false);
  assert.equal(fotoValida('javascript:alert(1)'), false);
});

test('sanear neutraliza color y importes del diagnóstico', () => {
  const { sanearDiagnostico } = cargarSaneadores();
  const malo = { hallazgos: [{ color: '#fff"><img src=x onerror=alert(1)>', texto: 'ok' }], cotizacion: [{ procedimiento: 'p', subtotal: '<img onerror=1>' }, { subtotal: '1500' }], total: '<b>' };
  const r = JSON.parse(JSON.stringify(sanearDiagnostico(malo)));
  assert.equal('color' in r.hallazgos[0], false);
  assert.equal(r.cotizacion[0].subtotal, 0);
  assert.equal(r.cotizacion[1].subtotal, 1500);
  assert.equal(r.total, 0);
  assert.equal(JSON.parse(sanearDiagnostico(JSON.stringify({ hallazgos: [{ color: '#a1b2c3' }] }))).hallazgos[0].color, '#a1b2c3');
});

test('photo-url-refresh no manda la sesión a un host que no sea el del proyecto', async () => {
  const src = read('smyl-photo-url-refresh.js');
  const calls = [];
  const win = { sb: { supabaseUrl: 'https://abc.supabase.co', auth: { getSession: async () => ({ data: { session: { access_token: 'JWT' } } }) } }, SUPA_KEY: 'k' };
  const ctx = { window: win, document: { addEventListener() {} }, fetch: async (u) => { calls.push(u); return { ok: true, json: async () => ({ signedURL: '/object/sign/camila-fotos/x?token=n' }) }; }, URL, Map, setTimeout, JSON, String, decodeURIComponent, encodeURIComponent, Object };
  vm.createContext(ctx); vm.runInContext(src, ctx);
  const api = win.SmylPhotoUrl;
  assert.equal(await api.refresh('https://evil.example/storage/v1/object/sign/camila-fotos/x.jpg?token=1'), null);
  assert.equal(calls.length, 0, 'no hubo fetch al host ajeno');
  const ok = await api.refresh('https://abc.supabase.co/storage/v1/object/sign/camila-fotos/y.jpg?token=1');
  assert.match(ok, /^https:\/\/abc\.supabase\.co\/storage\/v1\/object\/sign/);
  assert.equal(calls.length, 1);
});

test('los renderizadores de revisión clínica no inyectan HTML del diagnóstico', () => {
  for (const f of ['revision-clinica.html', 'revisionclinica.html']) {
    const s = read(f);
    assert.doesNotMatch(s, /background:' \+ \(h\.color/, f);
    assert.doesNotMatch(s, /<span>\$' \+ total/, f);
    assert.match(s, /\^#\[0-9a-fA-F\]\{3,8\}\$/, f);
    if (fs.existsSync(new URL('../mobile/www/' + f, import.meta.url))) assert.equal(read('mobile/www/' + f), s, 'copia móvil ' + f);
  }
});

test('esc() de smyl-lana-handoff escapa comillas y no deja salir de un atributo', async () => {
  const src = read('smyl-lana-handoff.js');
  const m = src.match(/function esc\(value\)\{[^\n]*\}/);
  assert.ok(m, 'esc presente');
  const esc = vm.runInNewContext('(' + m[0].replace('function esc', 'function') + ')');
  const out = esc('Juan" onmouseover="alert(1)" x=\'');
  assert.doesNotMatch(out, /["']/);
  assert.equal(esc('<b>&'), '&lt;b&gt;&amp;');
  assert.equal(esc(null), '');
  assert.match(read('app.html'), /smyl-lana-handoff\.js\?v=10/);
  assert.equal(read('mobile/www/smyl-lana-handoff.js'), src);
});
