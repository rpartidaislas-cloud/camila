// Medicamentos etapa 2b: acciones públicas photo / photo_remove / photo_list del núcleo de smyl-intake-interview (sin Deno ni red).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { manejarIntake, decodeJpegBase64, MAX_INTAKE_BYTES, MAX_PHOTO_REQUEST_BYTES, MAX_PHOTO_BYTES, PHOTO_PER_HOUR_PER_IP } from '../supabase/functions/_shared/smyl-intake-core.mjs';

const sha = (s) => createHash('sha256').update(s).digest('hex');
const ID = '3f2b8f0e-1c2d-4e5f-8a9b-0c1d2e3f4a5b';
const PHOTO = '9a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d';
const device = randomBytes(32).toString('base64url');

// JPEG sintético (no es una imagen real, pero tiene la estructura que se revisa): SOI, JFIF, tabla, SOS, datos, EOI. exif=true agrega APP1 «Exif».
function jpeg({ size = 600, exif = false } = {}) {
  const parts = [[0xff, 0xd8], [0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]];
  if (exif) parts.push([0xff, 0xe1, 0x00, 0x0a, 0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d]);
  parts.push([0xff, 0xdb, 0x00, 0x04, 0, 0], [0xff, 0xda, 0x00, 0x04, 0, 0]);
  const head = Buffer.from(parts.flat());
  const body = Buffer.alloc(Math.max(0, size - head.length - 2), 0x11);
  return Buffer.concat([head, body, Buffer.from([0xff, 0xd9])]);
}
const b64 = (buf) => buf.toString('base64');

function armar({ photoRate = true, store = async () => {}, reserve = { ok: true, photo_id: PHOTO, path: `t/${ID}/${PHOTO}.jpg` }, uploaded = { ok: true }, reserveError = null, listResult = null } = {}) {
  const calls = [];
  const deps = {
    rpc: async (name, args) => {
      calls.push({ name, args });
      if (name === 'camila_anon_rate_check') return args.p_ip.startsWith('smyl-intake-photo:') ? photoRate : true;
      if (name === 'smyl_interview_intake_photo_reserve') { if (reserveError) throw reserveError; return reserve; }
      if (name === 'smyl_interview_intake_photo_uploaded') return uploaded;
      if (name === 'smyl_interview_intake_photo_remove') return { ok: true };
      if (name === 'smyl_interview_intake_photo_list_public') return listResult || { ok: true, photos: [{ id: PHOTO, created_at: 'x' }, { id: 'no-uuid' }] };
      return { ok: true };
    },
    storePhoto: async (path, bytes) => { calls.push({ name: 'storePhoto', args: { path, n: bytes.length, first: bytes[0] } }); return store(path, bytes); },
    sha256: async (s) => sha(s), randomToken: (n) => randomBytes(n).toString('base64url'), now: () => Date.parse('2026-12-12T12:00:00Z'),
  };
  const run = (body) => manejarIntake({ method: 'POST', ip: '203.0.113.9', readBody: async () => (typeof body === 'string' ? body : JSON.stringify(body)), deps });
  return { calls, run, names: () => calls.map((c) => c.name), by: (n) => calls.filter((c) => c.name === n) };
}
const foto = (image, extra = {}) => ({ action: 'photo', id: ID, device, image, ...extra });

test('photo: JPEG sin EXIF → reserve, storePhoto y uploaded en ese orden, con la ruta de la base', async () => {
  const t = armar();
  const bytes = jpeg();
  const r = await t.run(foto(b64(bytes)));
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { ok: true, photo_id: PHOTO });
  assert.deepEqual(t.names().filter((n) => n !== 'camila_anon_rate_check'), ['smyl_interview_intake_photo_reserve', 'storePhoto', 'smyl_interview_intake_photo_uploaded']);
  assert.equal(t.by('storePhoto')[0].args.path, `t/${ID}/${PHOTO}.jpg`);
  assert.equal(t.by('storePhoto')[0].args.n, bytes.length);
  const up = t.by('smyl_interview_intake_photo_uploaded')[0].args;
  assert.deepEqual(up, { p_id: ID, p_device_hash: sha(device), p_photo: PHOTO, p_bytes: bytes.length });
  const limit = t.by('camila_anon_rate_check').find((c) => c.args.p_ip === 'smyl-intake-photo:203.0.113.9');
  assert.equal(limit.args.p_limite, PHOTO_PER_HOUR_PER_IP);
});

test('photo: rechaza PNG, EXIF, más de 2 MB, base64 roto y JPEG truncado; sin tocar la base ni el almacenamiento', async () => {
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(200, 1)]);
  const sinFin = jpeg().subarray(0, 300);
  const casos = [
    ['png', b64(png), 400], ['exif', b64(jpeg({ exif: true })), 400], ['grande', b64(jpeg({ size: MAX_PHOTO_BYTES + 1 })), 400],
    ['no base64', '!!!!not-base64!!!!', 400], ['relleno raro', 'AAA', 400], ['sin cierre', b64(sinFin), 400], ['vacío', '', 400], ['no es texto', 12345, 400],
  ];
  for (const [nombre, image, status] of casos) {
    const t = armar();
    const r = await t.run(foto(image));
    assert.equal(r.status, status, nombre);
    assert.equal(t.by('smyl_interview_intake_photo_reserve').length, 0, nombre);
    assert.equal(t.by('storePhoto').length, 0, nombre);
  }
  assert.equal(decodeJpegBase64(b64(jpeg({ size: MAX_PHOTO_BYTES }))).ok, true, 'justo 2 MB sí');
  assert.match(decodeJpegBase64(b64(jpeg({ exif: true }))).message, /ubicación/);
});

test('tope de tamaño: solo photo pasa de 64 KB; todo lo demás sigue en 64 KB', async () => {
  const grande = 'a'.repeat(MAX_INTAKE_BYTES + 10);
  for (const body of [
    { action: 'contact', id: ID, device, contact: { nombre: grande } },
    { action: 'submit', id: ID, device, answers: { x: grande } },
    { action: 'pair', token: grande },
    { action: 'photo_list', id: ID, device, pad: grande },
    { action: 'photo_remove', id: ID, device, photo_id: PHOTO, pad: grande },
    { action: 'realtime', id: ID, device, sdp: grande },
    { action: 'list', pad: grande },
    { action: 'desconocida', pad: grande },
  ]) {
    const t = armar();
    const r = await t.run(body);
    assert.equal(r.status, 413, body.action);
    assert.equal(t.calls.length, 0, 'ni siquiera cuenta el límite: se corta antes');
  }
  assert.equal((await armar().run('x'.repeat(MAX_INTAKE_BYTES + 1))).status, 413, 'cuerpo no JSON grande');
  // photo sí pasa de 64 KB, pero no de ~2.9 MB
  const t = armar();
  assert.equal((await t.run(foto(b64(jpeg({ size: 100 * 1024 }))))).status, 200);
  assert.equal((await armar().run(foto('A'.repeat(MAX_PHOTO_REQUEST_BYTES)))).status, 413);
  assert.ok(MAX_PHOTO_REQUEST_BYTES > Math.ceil(MAX_PHOTO_BYTES * 4 / 3) + 1000 && MAX_PHOTO_REQUEST_BYTES < 3 * 1024 * 1024);
});

test('photo: si falla el almacenamiento se libera la reserva y se responde un error genérico', async () => {
  const t = armar({ store: async () => { throw new Error('detalle interno del proveedor'); } });
  const r = await t.run(foto(b64(jpeg())));
  assert.equal(r.status, 500);
  assert.ok(!JSON.stringify(r).includes('proveedor'));
  assert.match(r.body.error, /continuar sin ella/);
  const rem = t.by('smyl_interview_intake_photo_remove');
  assert.equal(rem.length, 1);
  assert.equal(rem[0].args.p_photo, PHOTO);
  assert.equal(t.by('smyl_interview_intake_photo_uploaded').length, 0);
  // si «uploaded» dice que no, también se libera
  const u = armar({ uploaded: { ok: false } });
  assert.equal((await u.run(foto(b64(jpeg())))).status, 500);
  assert.equal(u.by('smyl_interview_intake_photo_remove').length, 1);
});

test('photo: enlace/dispositivo inválido, tope de 4 fotos y límite por IP', async () => {
  const malo = armar({ reserve: { ok: false } });
  const r1 = await malo.run(foto(b64(jpeg())));
  assert.equal(r1.status, 404);
  assert.equal(malo.by('storePhoto').length, 0);
  const sinId = await armar().run({ action: 'photo', id: 'no', device, image: b64(jpeg()) });
  assert.equal(sinId.status, 404);
  const max = armar({ reserveError: Object.assign(new Error('db_error'), { code: '54000' }) });
  const r2 = await max.run(foto(b64(jpeg())));
  assert.equal(r2.status, 409); assert.equal(r2.body.error, 'Ya alcanzó el máximo de fotos.');
  const sinAviso = armar({ reserveError: Object.assign(new Error('db_error'), { code: '23514' }) });
  assert.equal((await sinAviso.run(foto(b64(jpeg())))).status, 409);
  const lim = armar({ photoRate: false });
  const r3 = await lim.run(foto(b64(jpeg())));
  assert.equal(r3.status, 429);
  assert.equal(lim.by('smyl_interview_intake_photo_reserve').length, 0);
});

test('photo_list y photo_remove: mismo camino de id/dispositivo; la lista solo devuelve ids válidos', async () => {
  const t = armar();
  const l = await t.run({ action: 'photo_list', id: ID, device });
  assert.deepEqual(l, { status: 200, body: { ok: true, photos: [{ id: PHOTO }] } });
  assert.deepEqual(t.by('smyl_interview_intake_photo_list_public')[0].args, { p_id: ID, p_device_hash: sha(device) });
  const rm = await t.run({ action: 'photo_remove', id: ID, device, photo_id: PHOTO.toUpperCase() });
  assert.equal(rm.status, 200);
  assert.equal(t.by('smyl_interview_intake_photo_remove')[0].args.p_photo, PHOTO);
  assert.equal((await t.run({ action: 'photo_remove', id: ID, device, photo_id: 'x' })).status, 400);
  assert.equal((await armar().run({ action: 'photo_list', id: ID, device: 'corto' })).status, 404);
  // la base responde ok:false (dispositivo equivocado) → enlace inválido, sin detalles
  const ko = armar({ listResult: { ok: false } });
  assert.equal((await ko.run({ action: 'photo_list', id: ID, device })).status, 404);
  assert.equal((await ko.run({ action: 'photo_remove', id: ID, device, photo_id: PHOTO })).status, 200, 'quitar responde ok mientras la base lo acepta');
});

test('contrato estático: index.ts sube con service_role a un bucket privado y lee hasta ~2.9 MB; sin IA ni registros de datos', () => {
  const index = readFileSync(new URL('../supabase/functions/smyl-intake-interview/index.ts', import.meta.url), 'utf8');
  assert.match(index, /storage\.from\("smyl-intake-photos"\)\.upload\(path, bytes, \{ contentType: "image\/jpeg", upsert: false \}\)/);
  assert.match(index, /MAX_PHOTO_REQUEST_BYTES/);
  assert.doesNotMatch(index, /declared > MAX_INTAKE_BYTES|total > MAX_INTAKE_BYTES/);
  const core = readFileSync(new URL('../supabase/functions/_shared/smyl-intake-core.mjs', import.meta.url), 'utf8');
  const photoCode = core.slice(core.indexOf('async function manejarFoto'), core.indexOf('// ---- Voz de MILA'));
  assert.doesNotMatch(photoCode, /openai|anthropic|console\./i, 'la IA no lee las fotos y nada se registra');
  const life = readFileSync(new URL('../supabase/functions/file-lifecycle-maintenance/index.ts', import.meta.url), 'utf8');
  assert.match(life, /smyl_interview_intake_photo_cleanup_candidates/);
  assert.match(life, /from\('smyl-intake-photos'\)\.remove\(\[photo\.object_path\]\)/);
  assert.match(life, /smyl_interview_intake_photo_mark_deleted/);
  assert.ok(life.indexOf("remove([photo.object_path])") < life.indexOf('smyl_interview_intake_photo_mark_deleted'), 'primero el archivo, luego la marca');
  for (const b of ['smyl-intake-interview', 'file-lifecycle-maintenance']) {
    const bundle = readFileSync(new URL(`../docs/bundles/${b}.single-file.ts`, import.meta.url), 'utf8');
    assert.match(bundle, /smyl-intake-photos/, b);
  }
});

test('submit: si NO toma medicamentos se quitan en el servidor todas sus fotos antes de enviar; si sí, no se tocan', async () => {
  const sin = armar();
  const r = await sin.run({ action: 'submit', id: ID, device, answers: { reason: 'Revisión', medications_status: 'no' } });
  assert.equal(r.status, 200);
  const n = sin.names().filter((x) => x !== 'camila_anon_rate_check');
  assert.deepEqual(n, ['smyl_interview_intake_photo_list_public', 'smyl_interview_intake_photo_remove', 'smyl_interview_intake_submit'], 'solo el id válido se quita y antes de enviar');
  assert.equal(sin.by('smyl_interview_intake_photo_remove')[0].args.p_photo, PHOTO);
  const con = armar();
  assert.equal((await con.run({ action: 'submit', id: ID, device, answers: { reason: 'Revisión', medications_status: 'yes', medications: [{ name: 'Losartán', reason: 'La presión' }] } })).status, 200);
  assert.equal(con.by('smyl_interview_intake_photo_list_public').length, 0);
  assert.equal(con.by('smyl_interview_intake_photo_remove').length, 0);
  // «Sí» sin escribir el nombre (el documento queda «pending»): las fotos se conservan, son las más útiles
  for (const answers of [{ reason: 'x', medications_status: 'yes', medications: [] }, { reason: 'x', medications_status: 'yes' }]) {
    const t = armar();
    assert.equal((await t.run({ action: 'submit', id: ID, device, answers })).status, 200);
    assert.equal(t.by('smyl_interview_intake_photo_list_public').length, 0);
    assert.equal(t.by('smyl_interview_intake_photo_remove').length, 0);
  }
  // dispositivo inválido (la lista dice ok:false): enlace inválido sin quitar nada ni intentar el envío (un solo intento fallido)
  const ko = armar({ listResult: { ok: false } });
  assert.equal((await ko.run({ action: 'submit', id: ID, device, answers: { reason: 'x', medications_status: 'no' } })).status, 404);
  assert.equal(ko.by('smyl_interview_intake_photo_remove').length, 0);
  assert.equal(ko.by('smyl_interview_intake_submit').length, 0);
});

test('submit: sin la migración de fotos (función inexistente) el envío sigue; otro error de la base no envía', async () => {
  for (const code of ['PGRST202', '42883']) {
    const calls = [];
    const r = await manejarIntake({ method: 'POST', ip: '203.0.113.9', readBody: async () => JSON.stringify({ action: 'submit', id: ID, device, answers: { reason: 'x', medications_status: 'no' } }), deps: {
      rpc: async (name) => { calls.push(name); if (name === 'smyl_interview_intake_photo_list_public') throw Object.assign(new Error('db_error'), { code }); return name === 'camila_anon_rate_check' ? true : { ok: true }; },
      sha256: async (s) => sha(s), now: () => Date.parse('2026-12-12T12:00:00Z'),
    } });
    assert.equal(r.status, 200, code);
    assert.ok(calls.includes('smyl_interview_intake_submit'));
  }
  const calls = [];
  const r = await manejarIntake({ method: 'POST', ip: '203.0.113.9', readBody: async () => JSON.stringify({ action: 'submit', id: ID, device, answers: { reason: 'x', medications_status: 'no' } }), deps: {
    rpc: async (name) => { calls.push(name); if (name === 'smyl_interview_intake_photo_list_public') throw Object.assign(new Error('db_error'), { code: '57014' }); return name === 'camila_anon_rate_check' ? true : { ok: true }; },
    sha256: async (s) => sha(s), now: () => Date.parse('2026-12-12T12:00:00Z'),
  } });
  assert.equal(r.status, 500);
  assert.ok(!calls.includes('smyl_interview_intake_submit'), 'no se envía con fotos que contradicen la respuesta');
});

test('photo: rechaza APP1 XMP, APP13 (IPTC) y comentarios, no solo «Exif»', () => {
  const base = jpeg();
  const withSeg = (seg) => Buffer.concat([base.subarray(0, 20), Buffer.from(seg), base.subarray(20)]);
  const xmp = [0xff, 0xe1, 0x00, 0x08, 0x68, 0x74, 0x74, 0x70, 0x3a, 0x2f];
  const iptc = [0xff, 0xed, 0x00, 0x06, 0x50, 0x68, 0x6f, 0x74];
  const com = [0xff, 0xfe, 0x00, 0x05, 0x47, 0x50, 0x53];
  assert.equal(decodeJpegBase64(b64(base)).ok, true);
  for (const seg of [xmp, iptc, com]) assert.match(decodeJpegBase64(b64(withSeg(seg))).message, /datos ocultos/);
});
