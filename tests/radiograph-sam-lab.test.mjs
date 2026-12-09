// Motor remoto del laboratorio de radiografías (SAM 3 en Replicate): lector de ZIP y núcleo de la función, sin red.
import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { readFileSync } from 'node:fs';
import { readZipEntries, ZipError } from '../supabase/functions/_shared/zip-lite.ts';
import * as Lab from '../supabase/functions/_shared/replicate-sam-lab.ts';

/* ── Utilidades: un escritor de ZIP mínimo y PNG de prueba ─────────────────────────────────── */
const PNG = (extra = 0) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(80 + extra, 7)]);
function zip(files, { flags = 0, lieSize = null } = {}) {
  const locals = [], centrals = []; let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name), raw = Buffer.from(f.data ?? ''), method = f.method ?? 8;
    const body = method === 8 ? zlib.deflateRawSync(raw) : raw, crc = zlib.crc32(raw), declared = lieSize ?? raw.length;
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(flags, 6); local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(body.length, 18); local.writeUInt32LE(declared, 22); local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46); central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(flags, 8); central.writeUInt16LE(method, 10);
    central.writeUInt32LE(crc, 16); central.writeUInt32LE(body.length, 20); central.writeUInt32LE(declared, 24); central.writeUInt16LE(name.length, 28); central.writeUInt32LE(offset, 42);
    locals.push(local, name, body); centrals.push(central, name); offset += 30 + name.length + body.length;
  }
  const cd = Buffer.concat(centrals), eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(files.length, 8); eocd.writeUInt16LE(files.length, 10); eocd.writeUInt32LE(cd.length, 12); eocd.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, cd, eocd]));
}
const LIMITS = { maxEntries: 50, maxEntryBytes: 1_000_000, maxTotalBytes: 3_000_000 };

/* ── ZIP ───────────────────────────────────────────────────────────────────────────────────── */
test('zip-lite: lee entradas almacenadas y comprimidas, ignora carpetas, rutas peligrosas y lo que no se acepta', async () => {
  const bytes = zip([
    { name: 'masks/', data: '', method: 0 },
    { name: 'masks/mask_1.png', data: PNG(), method: 8 },
    { name: 'masks/mask_2.png', data: PNG(5), method: 0 },
    { name: '../evil.png', data: PNG() },
    { name: '/abs.png', data: PNG() },
    { name: 'notas.txt', data: 'hola' }
  ]);
  const out = await readZipEntries(bytes, { ...LIMITS, accept: (n) => /\.png$/i.test(n) });
  assert.deepEqual(out.map((e) => e.name), ['masks/mask_1.png', 'masks/mask_2.png']);
  assert.deepEqual(Buffer.from(out[0].data), PNG()); assert.deepEqual(Buffer.from(out[1].data), PNG(5));
});

test('zip-lite: falla cerrado ante archivos dañados, cifrados, demasiado grandes o que mienten sobre su tamaño', async () => {
  await assert.rejects(readZipEntries(new Uint8Array(10), LIMITS), ZipError);
  await assert.rejects(readZipEntries(new Uint8Array(100), LIMITS), /directorio central/);
  await assert.rejects(readZipEntries(zip([{ name: 'a.png', data: PNG() }], { flags: 1 }), LIMITS), /cifrado/);
  await assert.rejects(readZipEntries(zip(Array.from({ length: 5 }, (_, i) => ({ name: `m${i}.png`, data: PNG() }))), { ...LIMITS, maxEntries: 3 }), /demasiadas/);
  await assert.rejects(readZipEntries(zip([{ name: 'a.png', data: PNG(2000) }]), { ...LIMITS, maxEntryBytes: 500 }), /tamaño permitido/);
  await assert.rejects(readZipEntries(zip([{ name: 'a.png', data: PNG() }, { name: 'b.png', data: PNG() }]), { ...LIMITS, maxTotalBytes: 100 }), /tamaño total/);
  // Bomba: declara 100 bytes pero descomprime a ~2 MB; se corta al pasar el límite declarado.
  const bomb = zip([{ name: 'a.png', data: Buffer.alloc(2_000_000, 1) }], { lieSize: 100 });
  await assert.rejects(readZipEntries(bomb, LIMITS), ZipError);
  // Truncado a la mitad: el directorio central se pierde.
  const whole = zip([{ name: 'a.png', data: PNG() }]);
  await assert.rejects(readZipEntries(whole.slice(0, whole.length - 30), LIMITS), ZipError);
});

/* ── Validación de la solicitud ─────────────────────────────────────────────────────────── */
const jpeg = () => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 3)]);
const goodBody = (over = {}) => ({ confirm: true, mime: 'image/jpeg', imageBase64: jpeg().toString('base64'), prompt: 'teeth', threshold: 0.08, ...over });
const status = (fn) => { try { fn(); } catch (e) { return e.status; } return 'ok'; };

test('parseStartBody: exige confirmación, tipo y contenido de imagen, texto simple y umbral razonable', () => {
  assert.equal(Lab.parseStartBody(goodBody()).prompt, 'teeth');
  assert.equal(status(() => Lab.parseStartBody(goodBody({ confirm: false }))), 400);
  assert.equal(status(() => Lab.parseStartBody(goodBody({ confirm: 'true' }))), 400, 'sólo el booleano true cuenta');
  assert.equal(status(() => Lab.parseStartBody(goodBody({ mime: 'image/gif' }))), 400);
  assert.equal(status(() => Lab.parseStartBody(goodBody({ mime: 'image/png' }))), 400, 'los bytes no son PNG');
  assert.equal(status(() => Lab.parseStartBody(goodBody({ imageBase64: '' }))), 413);
  assert.equal(status(() => Lab.parseStartBody(goodBody({ imageBase64: '%%%' }))), 400);
  assert.equal(status(() => Lab.parseStartBody(goodBody({ imageBase64: Buffer.alloc(Lab.MAX_IMAGE_BYTES + 10, 0xff).toString('base64') }))), 413);
  for (const prompt of ['', ' ', 'a'.repeat(61), 'teeth; drop', '<img src=x>', '{"a":1}', '\n', '-teeth']) assert.equal(status(() => Lab.parseStartBody(goodBody({ prompt }))), 400, JSON.stringify(prompt));
  for (const prompt of ['teeth', 'dental implant', 'raíz, corona', "tooth's crown"]) assert.equal(status(() => Lab.parseStartBody(goodBody({ prompt }))), 'ok', prompt);
  for (const threshold of [0, 0.01, 0.7, NaN, 'x', null]) assert.equal(status(() => Lab.parseStartBody(goodBody({ threshold }))), 400, String(threshold));
  assert.equal(status(() => Lab.parseStartBody(null)), 400); assert.equal(status(() => Lab.parseStartBody([])), 400);
  assert.equal(status(() => Lab.parsePredictionId({ predictionId: 'abc123def456' })), 'ok');
  for (const id of ['', '../x', 'ABC', 'a b', 'x'.repeat(80), 12]) assert.equal(status(() => Lab.parsePredictionId({ predictionId: id })), 400, String(id));
  assert.equal(Lab.resolveVersion('x'), Lab.DEFAULT_VERSION); assert.equal(Lab.resolveVersion('A'.repeat(64)), 'a'.repeat(64)); assert.equal(Lab.resolveVersion(undefined), Lab.DEFAULT_VERSION);
});

/* ── Replicate (falso) ──────────────────────────────────────────────────────────────────── */
function fakeReplicate(script) {
  const calls = [];
  const fetch = async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method || 'GET', headers: init.headers || {}, body: init.body, redirect: init.redirect });
    return script(String(url), init, calls.length);
  };
  return { fetch, calls };
}
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
const deps = (fake, extra = {}) => ({ fetch: fake.fetch, token: 'r8_SECRETO', version: Lab.DEFAULT_VERSION, sleep: async () => {}, log: () => {}, ...extra });

test('crear predicción: manda versión, imagen como data URI y el prompt; nunca filtra el token en errores', async () => {
  const fake = fakeReplicate(() => json({ id: 'abcd1234efgh', status: 'starting' }, 201));
  const req = Lab.parseStartBody(goodBody({ prompt: 'tooth', threshold: 0.12 }));
  assert.deepEqual(await Lab.createPrediction(deps(fake), req), { id: 'abcd1234efgh', version: Lab.DEFAULT_VERSION });
  const sent = JSON.parse(fake.calls[0].body);
  assert.equal(fake.calls[0].url, 'https://api.replicate.com/v1/predictions');
  assert.equal(fake.calls[0].headers.Authorization, 'Bearer r8_SECRETO');
  assert.equal(sent.version, Lab.DEFAULT_VERSION);
  assert.match(sent.input.image, /^data:image\/jpeg;base64,/);
  assert.deepEqual([sent.input.prompt, sent.input.threshold, sent.input.mask_only, sent.input.return_zip, sent.input.save_overlay], ['tooth', 0.12, true, true, false]);
  const failing = fakeReplicate(() => new Response('detail: token r8_SECRETO inválido', { status: 401 }));
  await assert.rejects(Lab.createPrediction(deps(failing), req), (e) => e.status === 503 && !/r8_SECRETO/.test(e.message));
});

test('crear predicción: un 429/5xx se repite UNA vez; un error de red no se repite; otros errores se traducen', async () => {
  const req = Lab.parseStartBody(goodBody());
  let n = 0;
  const retry = fakeReplicate(() => (++n === 1 ? new Response('busy', { status: 429 }) : json({ id: 'abcd1234efgh' }, 201)));
  assert.equal((await Lab.createPrediction(deps(retry), req)).id, 'abcd1234efgh'); assert.equal(retry.calls.length, 2);
  const always = fakeReplicate(() => new Response('x', { status: 503 }));
  await assert.rejects(Lab.createPrediction(deps(always), req), (e) => e.status === 502); assert.equal(always.calls.length, 2);
  const net = fakeReplicate(() => { throw new Error('ECONNRESET'); });
  await assert.rejects(Lab.createPrediction(deps(net), req), (e) => e.status === 502); assert.equal(net.calls.length, 1, 'no se sabe si el proveedor la creó: no se repite');
  for (const [upstream, expected] of [[402, 503], [404, 503], [422, 502]]) await assert.rejects(Lab.createPrediction(deps(fakeReplicate(() => new Response('', { status: upstream }))), req), (e) => e.status === expected, String(upstream));
  await assert.rejects(Lab.createPrediction(deps(fakeReplicate(() => json({ id: '../x' }, 201))), req), (e) => e.status === 502, 'id inesperado');
});

test('estado: procesando → éxito con máscaras PNG en base64, en orden numérico', async () => {
  const zipBytes = zip([{ name: 'mask_10.png', data: PNG(3) }, { name: 'mask_2.png', data: PNG(1) }, { name: 'overlay.jpg', data: 'x' }]);
  let step = 0;
  const fake = fakeReplicate((url) => {
    if (url.startsWith('https://api.replicate.com/v1/predictions/')) return ++step === 1 ? json({ status: 'processing' }) : json({ status: 'succeeded', output: 'https://replicate.delivery/pbxt/abc/masks.zip' });
    return new Response(zipBytes, { status: 200, headers: { 'content-length': String(zipBytes.length) } });
  });
  assert.deepEqual(await Lab.getStatus(deps(fake), 'abcd1234efgh'), { status: 'processing' });
  const done = await Lab.getStatus(deps(fake), 'abcd1234efgh');
  assert.equal(done.status, 'succeeded');
  assert.deepEqual(done.masks.map((m) => m.name), ['mask_2.png', 'mask_10.png']);
  assert.deepEqual(Buffer.from(done.masks[0].png, 'base64'), PNG(1));
  const download = fake.calls.at(-1); assert.equal(download.redirect, 'error', 'no sigue redirecciones al descargar el resultado');
  assert.equal(download.headers.Authorization, undefined, 'el token no viaja al CDN de resultados');
  const salida = fakeReplicate((url) => url.includes('/predictions/') ? json({ status: 'succeeded', output: ['https://replicate.delivery/x/y.zip'] }) : new Response(zipBytes));
  assert.equal((await Lab.getStatus(deps(salida), 'abcd1234efgh')).status, 'succeeded', 'también acepta la salida como lista');
});

test('estado: fallos del servicio, errores y direcciones de salida no permitidas (SSRF)', async () => {
  for (const s of ['failed', 'canceled']) { const r = await Lab.getStatus(deps(fakeReplicate(() => json({ status: s, error: 'detalle interno r8_SECRETO' }))), 'abcd1234efgh'); assert.equal(r.status, s); assert.doesNotMatch(JSON.stringify(r), /r8_SECRETO|detalle/); }
  await assert.rejects(Lab.getStatus(deps(fakeReplicate(() => json({ status: 'weird' }))), 'abcd1234efgh'), (e) => e.status === 502);
  await assert.rejects(Lab.getStatus(deps(fakeReplicate(() => new Response('', { status: 404 }))), 'abcd1234efgh'), (e) => e.status === 404);
  for (const output of ['http://replicate.delivery/a.zip', 'https://evil.example/a.zip', 'https://replicate.delivery.evil.example/a.zip', 'https://user:pw@replicate.delivery/a.zip', 'http://169.254.169.254/latest/meta-data', 'file:///etc/passwd', 'nada', null]) {
    const fake = fakeReplicate((url) => url.includes('/predictions/') ? json({ status: 'succeeded', output }) : new Response('SECRETO'));
    await assert.rejects(Lab.getStatus(deps(fake), 'abcd1234efgh'), (e) => e.status === 502, String(output));
    assert.equal(fake.calls.length, 1, 'no se pidió la dirección rechazada: ' + output);
  }
  assert.equal(Lab.validateOutputUrl('https://pbxt.replicate.delivery/x.zip'), 'https://pbxt.replicate.delivery/x.zip');
});

test('estado: resultado demasiado grande, vacío o con formato inesperado se rechaza sin colgarse', async () => {
  const big = new Response(new ReadableStream({ pull(c) { c.enqueue(new Uint8Array(1_000_000)); } }), { status: 200 });
  await assert.rejects(Lab.getStatus(deps(fakeReplicate((url) => url.includes('/predictions/') ? json({ status: 'succeeded', output: 'https://replicate.delivery/x.zip' }) : big)), 'abcd1234efgh'), (e) => e.status === 502 && /grande/.test(e.message));
  const declared = new Response('x', { status: 200, headers: { 'content-length': String(Lab.MAX_ZIP_BYTES + 1) } });
  await assert.rejects(Lab.getStatus(deps(fakeReplicate((url) => url.includes('/predictions/') ? json({ status: 'succeeded', output: 'https://replicate.delivery/x.zip' }) : declared)), 'abcd1234efgh'), (e) => e.status === 502);
  const notZip = fakeReplicate((url) => url.includes('/predictions/') ? json({ status: 'succeeded', output: 'https://replicate.delivery/x.zip' }) : new Response('esto no es un zip'.repeat(5)));
  await assert.rejects(Lab.getStatus(deps(notZip), 'abcd1234efgh'), (e) => e.status === 502 && /formato/.test(e.message));
  const noPng = fakeReplicate((url) => url.includes('/predictions/') ? json({ status: 'succeeded', output: 'https://replicate.delivery/x.zip' }) : new Response(zip([{ name: 'a.png', data: 'no soy png' }])));
  assert.deepEqual((await Lab.getStatus(deps(noPng), 'abcd1234efgh')).masks, [], 'una entrada .png que no es PNG se descarta');
});

test('cancelar: mejor esfuerzo, nunca lanza', async () => {
  const fake = fakeReplicate(() => { throw new Error('red'); });
  await Lab.cancelPrediction(deps(fake), 'abcd1234efgh');
  assert.equal(fake.calls[0].url, 'https://api.replicate.com/v1/predictions/abcd1234efgh/cancel');
});

test('el núcleo no usa secretos ni almacenamiento y no registra imágenes', () => {
  const src = readFileSync(new URL('../supabase/functions/_shared/replicate-sam-lab.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /Deno\.env|localStorage|console\.(log|error|warn)\(.*(imageBase64|imageBytes|image:)/);
  assert.doesNotMatch(src, /log\?\.\(\{[^}]*(imageBase64|imageBytes|prompt:)/, 'el log no lleva imagen ni texto de búsqueda');
});

/* ── Acceso, tope y firma ───────────────────────────────────────────────────────────────────── */
test('checkAccess: falla cerrado — bandera, token, lista de clínicas y titularidad', () => {
  const ok = { flag: '1', token: 't', userId: 'AAA', tenantId: 'AAA', allowList: 'bbb, aaa' };
  assert.equal(Lab.checkAccess(ok), null, 'sin importar mayúsculas ni espacios');
  assert.equal(Lab.checkAccess({ ...ok, flag: undefined }).status, 503); assert.equal(Lab.checkAccess({ ...ok, flag: 'true' }).status, 503);
  assert.equal(Lab.checkAccess({ ...ok, token: '' }).status, 503);
  for (const allowList of [undefined, '', ' , ']) assert.equal(Lab.checkAccess({ ...ok, allowList }).status, 503, 'sin lista nadie entra: ' + allowList);
  assert.equal(Lab.checkAccess({ ...ok, allowList: 'zzz' }).status, 403, 'cualquier cuenta registrada no basta');
  assert.equal(Lab.checkAccess({ ...ok, allowList: '*', userId: 'zzz', tenantId: 'zzz' }), null, '«*» abre a cualquier titular');
  assert.equal(Lab.checkAccess({ ...ok, allowList: '*', userId: 'u', tenantId: 'clinica' }).status, 403, 'con «*» el staff sigue sin entrar');
  assert.equal(Lab.checkAccess({ ...ok, allowList: '*', token: '' }).status, 503); assert.equal(Lab.checkAccess({ ...ok, allowList: '*', flag: '0' }).status, 503);
  assert.equal(Lab.checkAccess({ ...ok, tenantId: 'bbb' }).status, 403, 'staff (usuario distinto de la clínica) no entra aunque la clínica esté autorizada');
  assert.equal(Lab.checkAccess({ ...ok, userId: null }).status, 403); assert.equal(Lab.checkAccess({ ...ok, tenantId: null }).status, 403);
});

test('parseHourlyLimit: un valor mal escrito no desactiva el tope', () => {
  assert.equal(Lab.parseHourlyLimit(undefined), 20); assert.equal(Lab.parseHourlyLimit('veinte'), 20); assert.equal(Lab.parseHourlyLimit('1e9'), 20);
  assert.equal(Lab.parseHourlyLimit('0'), 20); assert.equal(Lab.parseHourlyLimit('-3'), 20); assert.equal(Lab.parseHourlyLimit('2.5'), 20);
  assert.equal(Lab.parseHourlyLimit('5'), 5); assert.equal(Lab.parseHourlyLimit('100'), 100);
});

test('parseGlobalHourlyLimit: por omisión 100 y un valor mal escrito no quita el tope', () => {
  assert.equal(Lab.parseGlobalHourlyLimit(undefined), 100); assert.equal(Lab.parseGlobalHourlyLimit('x'), 100); assert.equal(Lab.parseGlobalHourlyLimit('0'), 100); assert.equal(Lab.parseGlobalHourlyLimit('1e9'), 100);
  assert.equal(Lab.parseGlobalHourlyLimit('250'), 250); assert.equal(Lab.parseGlobalHourlyLimit('1000'), 1000); assert.equal(Lab.parseGlobalHourlyLimit('1001'), 100);
});

test('firma de predicción: status/cancel sólo para la clínica que la creó', async () => {
  const sig = await Lab.signPrediction('secreto', 'abcd1234efgh', 'clinica-a');
  await Lab.verifyPrediction('secreto', 'abcd1234efgh', 'clinica-a', sig);
  for (const [secret, id, tenant, ticket] of [['secreto', 'abcd1234efgh', 'clinica-b', sig], ['secreto', 'otro12345678', 'clinica-a', sig], ['otro-secreto', 'abcd1234efgh', 'clinica-a', sig], ['secreto', 'abcd1234efgh', 'clinica-a', ''], ['secreto', 'abcd1234efgh', 'clinica-a', undefined], ['secreto', 'abcd1234efgh', 'clinica-a', sig.slice(0, -1)], ['secreto', 'abcd1234efgh', 'clinica-a', 12]]) {
    await assert.rejects(Lab.verifyPrediction(secret, id, tenant, ticket), (e) => e.status === 403);
  }
});

test('el handler comprueba bandera y autorización antes de validar o gastar cupo, y firma status/cancel', () => {
  const src = readFileSync(new URL('../supabase/functions/radiograph-sam-lab/index.ts', import.meta.url), 'utf8');
  const at = (re) => src.search(re);
  assert.ok(at(/checkAccess\(\{ flag: Deno/) < at(/requireUser\(/) && at(/requireUser\(/) < at(/RADIOGRAPH_SAM_LAB_TENANTS/) && at(/RADIOGRAPH_SAM_LAB_TENANTS/) < at(/parseStartBody\(body\)/) && at(/parseStartBody\(body\)/) < at(/checkLimitSinConsumir\(/) && at(/checkLimitSinConsumir\(/) < at(/checkLimitClinicaPorHora\(tenantId/) && at(/checkLimitClinicaPorHora\(tenantId/) < at(/checkLimitClinicaPorHora\("global"/) && at(/checkLimitClinicaPorHora\("global"/) < at(/createPrediction\(deps/));
  assert.match(src, /verifyPrediction\(token, id, tenantId, body\.ticket\)/); assert.match(src, /parseHourlyLimit\(/);
  assert.match(src, /readBodyText\(req/);
  assert.match(readFileSync(new URL('../supabase/config.toml', import.meta.url), 'utf8'), /\[functions\.radiograph-sam-lab\]\s*verify_jwt = true/);
});
