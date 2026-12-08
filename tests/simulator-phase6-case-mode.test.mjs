// Simulador · fase 6 — «Aclarar» se guarda como mode:'whitening'; si la base aún no lo admite, un reintento con el mapeo antiguo;
// al leer, ambos formatos son «Aclarar». Sin red.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const M = require('../smyl-case-model.js');
const { connect } = require('../smyl-case-client.js');

const TENANT = '11111111-1111-4111-8111-111111111111', PATIENT = '22222222-2222-4222-8222-222222222222', CASE = '33333333-3333-4333-8333-333333333333';
const BYTES = new Uint8Array(1000).map((_, i) => i % 251);
const SHA = await M.digest(BYTES);
globalThis.SmylSecureFiles = { verify: async () => {} };
const asset = (role) => ({ path: [TENANT, CASE, 'frontal', role + '-' + SHA + '.jpeg'].join('/'), sha256: SHA, bytes: 1000, mime: 'image/jpeg' });
const documento = (mode, alignmentStyle) => ({ schema: 1, settings: { mode, arch: 'upper', shadeGuide: 'classical', tone: 'A1', alignmentStyle, finish: 'natural', construction: 'layered', intensity: 'balanced', instructions: '' }, views: [{ view: 'frontal', original: asset('original'), result: asset('result') }] });

function conectar(rpcSave) {
  const log = [];
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: TENANT, is_anonymous: false } } }), getSession: async () => ({ data: { session: { user: { id: TENANT, is_anonymous: false } } } }) },
    rpc: async (name, args) => {
      if (name === 'smyl_case_capabilities') return { data: { schema: 1, enabled: true, tenant_id: TENANT, bucket: 'smyl-case-photos', private: true } };
      if (name === 'smyl_save_patient_case') { log.push(args.p_document.settings); return rpcSave(args, log.length); }
      throw new Error('rpc inesperada ' + name);
    },
    storage: { from: () => ({ upload: async () => ({ data: {} }) }) },
  };
  return connect(client, TENANT, () => true).then((api) => ({ api, log }));
}
const fila = (args) => ({ data: { id: args.p_id, tenant_id: TENANT, patient_id: PATIENT, document: args.p_document } });
// Las dos imágenes del caso (original y resultado) con el mismo contenido sintético.
const sinSubidas = (doc) => ({ id: CASE, patient_id: PATIENT, document: doc, uploads: ['original', 'result'].map((role) => ({ path: asset(role).path, sha256: SHA, mime: 'image/jpeg', bytes: 1000, blob: new Blob([BYTES], { type: 'image/jpeg' }) })) });

test('modelo: «Aclarar» se guarda como mode whitening (sin el truco veneers); los demás modos no cambian', () => {
  const foto = { view: 'frontal', b64: 'AAAA', mimeType: 'image/jpeg' };
  const estado = (mode, extra) => ({ photos: [foto], results: { frontal: 'data:image/jpeg;base64,AAAA' }, smileDesign: { mode, arch: 'upper', alignmentStyle: 'complete', ...extra }, vitaTone: 'A1' });
  assert.equal(M.snapshot(estado('whitening')).settings.mode, 'whitening');
  assert.equal(M.snapshot(estado('whitening')).settings.alignmentStyle, 'whitening');
  for (const mode of ['veneers', 'alignment', 'combined']) assert.equal(M.snapshot(estado(mode)).settings.mode, mode);
  assert.throws(() => M.snapshot(estado('otro')), /CASE_INVALID/);
});

test('lectura: whitening y el mapeo antiguo se interpretan igual como «Aclarar»; lo demás, como antes', () => {
  assert.equal(M.caseMode({ mode: 'whitening' }), 'whitening');
  assert.equal(M.caseMode({ mode: 'veneers', alignmentStyle: 'whitening' }), 'whitening');
  assert.equal(M.modeLabel({ mode: 'whitening' }), 'Aclarar');
  assert.equal(M.modeLabel({ mode: 'veneers', alignmentStyle: 'whitening' }), 'Aclarar');
  assert.equal(M.caseMode({ mode: 'veneers', alignmentStyle: 'faithful' }), 'veneers');
  assert.equal(M.modeLabel({ mode: 'veneers', alignmentStyle: 'faithful' }), 'Carillas');
  assert.equal(M.caseMode({ mode: 'alignment' }), 'alignment');
  assert.equal(M.caseMode({ mode: 'combined' }), 'combined');
  assert.equal(M.caseMode(null), 'veneers');
  assert.equal(M.caseMode({ mode: 'raro' }), 'veneers');
});

test('legacyDocument: solo cambia el modo de whitening y no toca el original', () => {
  const doc = documento('whitening', 'whitening');
  const viejo = M.legacyDocument(doc);
  assert.equal(viejo.settings.mode, 'veneers'); assert.equal(viejo.settings.alignmentStyle, 'whitening');
  assert.equal(doc.settings.mode, 'whitening', 'el documento original no se muta');
  assert.deepEqual({ ...viejo, settings: { ...viejo.settings, mode: 'whitening' } }, doc);
  assert.equal(M.legacyDocument(documento('veneers', 'faithful')), null);
  assert.equal(M.legacyDocument(null), null);
});

test('guardado con la migración aplicada: una sola llamada con mode whitening', async () => {
  const { api, log } = await conectar(async (args) => fila(args));
  const doc = documento('whitening', 'whitening');
  const fila1 = await api.save(sinSubidas(doc));
  assert.equal(log.length, 1); assert.equal(log[0].mode, 'whitening');
  assert.equal(fila1.document.settings.mode, 'whitening');
});

test('guardado sin la migración: la base rechaza el modo, se reintenta UNA vez con el mapeo antiguo y queda una línea en consola', async () => {
  const { api, log } = await conectar(async (args, n) => n === 1 ? { error: { code: '22023', message: 'Invalid case settings' } } : fila(args));
  const infos = []; const previa = console.info; console.info = (...a) => infos.push(a.join(' '));
  let row;
  try { row = await api.save(sinSubidas(documento('whitening', 'whitening'))); } finally { console.info = previa; }
  assert.deepEqual(log.map((s) => [s.mode, s.alignmentStyle]), [['whitening', 'whitening'], ['veneers', 'whitening']]);
  assert.equal(row.document.settings.mode, 'veneers', 'lo guardado es lo que se envió en el reintento');
  assert.equal(M.caseMode(row.document.settings), 'whitening');
  assert.equal(infos.length, 1); assert.match(infos[0], /\[SMYL\] guardado de «Aclarar»/);
});

test('guardado: el reintento es uno solo y solo ante «Invalid case settings»; otros errores y otros modos no se reintentan', async () => {
  const siempreRechaza = await conectar(async () => ({ error: { code: '22023', message: 'Invalid case settings' } }));
  await assert.rejects(siempreRechaza.api.save(sinSubidas(documento('whitening', 'whitening'))), (e) => e.message === 'Invalid case settings');
  assert.equal(siempreRechaza.log.length, 2, 'una llamada y un reintento, no más');
  const otroError = await conectar(async () => ({ error: { code: '42501', message: 'Case access denied' } }));
  await assert.rejects(otroError.api.save(sinSubidas(documento('whitening', 'whitening'))), (e) => e.message === 'Case access denied');
  assert.equal(otroError.log.length, 1);
  const otroModo = await conectar(async () => ({ error: { code: '22023', message: 'Invalid case settings' } }));
  await assert.rejects(otroModo.api.save(sinSubidas(documento('veneers', 'faithful'))), (e) => e.message === 'Invalid case settings');
  assert.equal(otroModo.log.length, 1, 'solo «Aclarar» tiene mapeo antiguo');
});

test('guardado: el eco del servidor debe coincidir con lo que se envió (el original o el del reintento), nunca con otra cosa', async () => {
  const { api } = await conectar(async (args) => ({ data: { id: args.p_id, tenant_id: TENANT, patient_id: PATIENT, document: documento('alignment', 'faithful') } }));
  await assert.rejects(api.save(sinSubidas(documento('whitening', 'whitening'))), /CASE_INVALID/);
});

test('estático: el orden de despliegue (migración → app) está documentado y la app funciona sin la migración', () => {
  const sql = read('supabase/migrations/20261219100000_smyl_patient_case_whitening_mode.sql');
  assert.match(sql, /Orden de despliegue: esta migración \(a mano\) -> app/);
  assert.match(sql, /reintenta una vez con el mapeo antiguo/);
  assert.match(read('smyl-case-client.js'), /Migración 20261219100000 aún sin aplicar/);
  for (const f of ['smyl-case-model.js', 'smyl-case-client.js']) assert.equal(read('mobile/www/' + f), read(f), f);
});

test('guardado: si el reintento antiguo se inserta pero la respuesta se pierde, el siguiente intento manda el MISMO documento y recibe la fila (no 40001)', async () => {
  let fase = 0, guardada = null;
  const servidor = async (args) => {
    const modo = args.p_document.settings.mode;
    if (guardada) {
      if (JSON.stringify(guardada) !== JSON.stringify(args.p_document)) return { error: { code: '40001', message: 'Case identity conflict' } };
      return fila(args);
    }
    if (modo === 'whitening' && fase === 0) { fase = 1; return { error: { code: '22023', message: 'Invalid case settings' } }; } // migración sin aplicar
    guardada = args.p_document; // legacy se inserta...
    if (fase === 1) { fase = 2; return { error: { code: '08006', message: 'respuesta perdida' } }; } // ...y la respuesta no llega
    return fila(args);
  };
  const { api, log } = await conectar(servidor);
  const intento1 = sinSubidas(documento('whitening', 'whitening'));
  await assert.rejects(api.save(intento1), (e) => e.code === '08006');
  assert.equal(intento1.document.settings.mode, 'veneers', 'el intento conserva el documento enviado');
  const fila2 = await api.save(intento1); // reintento / autosave con el mismo intento
  assert.equal(fila2.id, CASE);
  assert.equal(log.at(-1).mode, 'veneers');
});

test('guardado: con la migración aplicada, el documento del mapeo antiguo también se acepta con el mismo id', async () => {
  const { api } = await conectar(async (args) => fila(args));
  const viejo = M.legacyDocument(documento('whitening', 'whitening'));
  assert.equal((await api.save(sinSubidas(viejo))).document.settings.mode, 'veneers');
});
