// Núcleo del motor remoto del laboratorio de segmentación en radiografías (SAM 3 alojado en Replicate, con prompt de texto).
// Es una herramienta de COMPARACIÓN para la persona propietaria, no parte del flujo clínico: no recibe paciente, no guarda la imagen ni
// las máscaras, y no escribe nada en la base. Lo que sí hace es enviar la imagen a un tercero (Replicate), por eso el handler exige
// propietario, confirmación explícita, bandera de activación y tope por hora.
// Todo lo de red se inyecta (`deps.fetch`) para poder probarlo sin salir a Internet. Sin tipos especiales: corre igual en Deno y en Node.
import { readZipEntries } from './zip-lite.ts';

export class LabError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.name = 'LabError'; this.status = status; }
}

// Versión usada por segment-teeth entre julio y agosto de 2026 (SAM 3 con prompt de texto). Se puede cambiar con el secreto RADIOGRAPH_SAM_LAB_VERSION.
export const DEFAULT_VERSION = 'd73db077226443ba4fafd34e233b3626b552eac2a433f90c7c32a9ac89bd9e72';
export const MAX_IMAGE_BYTES = 1_500_000;          // la página reduce la imagen antes de enviarla
export const MAX_BODY_CHARS = 2_300_000;           // base64 de MAX_IMAGE_BYTES + JSON
export const MAX_ZIP_BYTES = 12 * 1024 * 1024;
export const MAX_MASKS = 120;
const PROMPT_RE = /^[\p{L}\p{N}][\p{L}\p{N} ,.'-]{0,59}$/u;
const PREDICTION_ID_RE = /^[a-z0-9]{8,64}$/;
const TIMEOUT_MS = 25_000;
const VERSION_RE = /^[a-f0-9]{64}$/;

export interface LabDeps {
  fetch: (input: string, init?: Record<string, unknown>) => Promise<Response>;
  token: string;
  version: string;
  sleep?: (ms: number) => Promise<void>;
  log?: (event: Record<string, unknown>) => void;
}
export interface StartRequest { imageBytes: Uint8Array; mime: string; prompt: string; threshold: number }

function asRecord(v: unknown): Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new LabError(400, 'Cuerpo no válido.');
  return v as Record<string, unknown>;
}

function decodeBase64(text: string): Uint8Array {
  let binary: string;
  try { binary = atob(text); } catch { throw new LabError(400, 'La imagen no es base64 válida.'); }
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}
export function encodeBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}
const startsWith = (b: Uint8Array, magic: number[]): boolean => magic.every((v, i) => b[i] === v);

export function parseStartBody(body: unknown): StartRequest {
  const b = asRecord(body);
  if (b.confirm !== true) throw new LabError(400, 'Falta la confirmación de que la imagen está autorizada para enviarse al servicio remoto.');
  const mime = String(b.mime || '');
  if (mime !== 'image/jpeg' && mime !== 'image/png') throw new LabError(400, 'Usa una imagen JPEG o PNG.');
  const raw = typeof b.imageBase64 === 'string' ? b.imageBase64 : '';
  if (!raw || raw.length > MAX_BODY_CHARS) throw new LabError(413, 'La imagen es demasiado grande. La página la reduce antes de enviarla.');
  const imageBytes = decodeBase64(raw);
  if (imageBytes.length < 64 || imageBytes.length > MAX_IMAGE_BYTES) throw new LabError(413, 'La imagen es demasiado grande o está vacía.');
  const magicOk = mime === 'image/jpeg' ? startsWith(imageBytes, [0xff, 0xd8, 0xff]) : startsWith(imageBytes, [0x89, 0x50, 0x4e, 0x47]);
  if (!magicOk) throw new LabError(400, 'El contenido no corresponde al tipo de imagen declarado.');
  const prompt = String(b.prompt ?? '').trim();
  if (!PROMPT_RE.test(prompt)) throw new LabError(400, 'El texto de búsqueda debe tener entre 1 y 60 caracteres (letras, números y signos simples).');
  const threshold = Number(b.threshold);
  if (!Number.isFinite(threshold) || threshold < 0.02 || threshold > 0.6) throw new LabError(400, 'El umbral debe estar entre 0,02 y 0,6.');
  return { imageBytes, mime, prompt, threshold };
}

export function parsePredictionId(body: unknown): string {
  const id = String(asRecord(body).predictionId ?? '');
  if (!PREDICTION_ID_RE.test(id)) throw new LabError(400, 'Identificador de predicción no válido.');
  return id;
}

export function resolveVersion(configured: string | undefined | null): string {
  const v = String(configured || '').trim().toLowerCase();
  return VERSION_RE.test(v) ? v : DEFAULT_VERSION;
}

export function buildInput(req: StartRequest): Record<string, unknown> {
  return {
    image: `data:${req.mime};base64,${encodeBase64(req.imageBytes)}`,
    prompt: req.prompt,
    threshold: req.threshold,
    mask_only: true,
    return_zip: true,
    save_overlay: false,
  };
}

const API = 'https://api.replicate.com/v1';
function headers(deps: LabDeps): Record<string, string> { return { Authorization: `Bearer ${deps.token}`, 'Content-Type': 'application/json' }; }
const wait = (deps: LabDeps, ms: number) => (deps.sleep ? deps.sleep(ms) : new Promise((r) => setTimeout(r, ms)));

function mapUpstream(status: number): LabError {
  if (status === 401 || status === 403) return new LabError(503, 'El servicio remoto no está configurado correctamente.');
  if (status === 402) return new LabError(503, 'El servicio remoto no tiene saldo disponible.');
  if (status === 404) return new LabError(503, 'El modelo remoto no está disponible.');
  if (status === 429) return new LabError(429, 'El servicio remoto está saturado. Intenta de nuevo en un momento.');
  return new LabError(502, 'El servicio remoto no aceptó la solicitud.');
}

// Un 429/5xx al CREAR significa que no se creó ninguna predicción: es seguro repetirlo una vez sin duplicar cobro. Un error de red no se repite
// (no se sabe si el proveedor sí la creó).
export async function createPrediction(deps: LabDeps, req: StartRequest): Promise<{ id: string; version: string }> {
  const payload = JSON.stringify({ version: deps.version, input: buildInput(req) });
  for (let attempt = 1; attempt <= 2; attempt++) {
    let res: Response;
    try { res = await deps.fetch(`${API}/predictions`, { method: 'POST', headers: headers(deps), body: payload, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) }); }
    catch { deps.log?.({ event: 'create_network_error' }); throw new LabError(502, 'No se pudo contactar al servicio remoto.'); }
    if (res.ok) {
      const data = await res.json().catch(() => null) as Record<string, unknown> | null;
      const id = String(data?.id ?? '');
      if (!PREDICTION_ID_RE.test(id)) throw new LabError(502, 'El servicio remoto respondió algo inesperado.');
      deps.log?.({ event: 'prediction_created', predictionId: id });
      return { id, version: deps.version };
    }
    deps.log?.({ event: 'create_rejected', upstream: res.status, attempt });
    if ((res.status === 429 || res.status >= 500) && attempt === 1) { await wait(deps, 1200); continue; }
    throw mapUpstream(res.status);
  }
  throw new LabError(502, 'El servicio remoto no aceptó la solicitud.');
}

export function validateOutputUrl(raw: unknown): string {
  let url: URL;
  try { url = new URL(String(raw)); } catch { throw new LabError(502, 'El servicio remoto devolvió una dirección inválida.'); }
  const host = url.hostname.toLowerCase();
  if (url.protocol !== 'https:' || url.username || url.password || (host !== 'replicate.delivery' && !host.endsWith('.replicate.delivery'))) {
    throw new LabError(502, 'El servicio remoto devolvió una dirección no permitida.');
  }
  return url.toString();
}

async function readLimited(res: Response, maxBytes: number): Promise<Uint8Array> {
  const declared = Number(res.headers.get('content-length') || 0);
  if (declared > maxBytes) throw new LabError(502, 'El resultado remoto es demasiado grande.');
  if (!res.body) throw new LabError(502, 'El resultado remoto está vacío.');
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > maxBytes) { await reader.cancel(); throw new LabError(502, 'El resultado remoto es demasiado grande.'); }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}

export interface MaskOut { name: string; png: string }
export async function masksFromZip(bytes: Uint8Array): Promise<MaskOut[]> {
  const entries = await readZipEntries(bytes, { maxEntries: 200, maxEntryBytes: 3_000_000, maxTotalBytes: 12_000_000, accept: (n) => /\.png$/i.test(n) });
  const masks = entries
    .filter((e) => startsWith(e.data, [0x89, 0x50, 0x4e, 0x47]))
    .sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }))
    .slice(0, MAX_MASKS)
    .map((e) => ({ name: e.name.split('/').pop() || e.name, png: encodeBase64(e.data) }));
  return masks;
}

export interface StatusResult { status: 'processing' | 'succeeded' | 'failed' | 'canceled'; masks?: MaskOut[]; error?: string }
export async function getStatus(deps: LabDeps, predictionId: string): Promise<StatusResult> {
  let res: Response;
  try { res = await deps.fetch(`${API}/predictions/${predictionId}`, { method: 'GET', headers: headers(deps), redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) }); }
  catch { throw new LabError(502, 'No se pudo consultar al servicio remoto.'); }
  if (!res.ok) { deps.log?.({ event: 'status_rejected', upstream: res.status, predictionId }); throw res.status === 404 ? new LabError(404, 'No existe esa predicción.') : mapUpstream(res.status); }
  const data = await res.json().catch(() => null) as Record<string, unknown> | null;
  const status = String(data?.status ?? '');
  if (status === 'starting' || status === 'processing') return { status: 'processing' };
  if (status === 'failed' || status === 'canceled') { deps.log?.({ event: 'prediction_' + status, predictionId }); return { status, error: 'El servicio remoto no pudo completar la segmentación.' }; }
  if (status !== 'succeeded') throw new LabError(502, 'El servicio remoto respondió algo inesperado.');
  const output = Array.isArray(data?.output) ? (data!.output as unknown[])[0] : data?.output;
  const url = validateOutputUrl(output);
  let zipRes: Response;
  try { zipRes = await deps.fetch(url, { method: 'GET', redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) }); }
  catch { throw new LabError(502, 'No se pudo descargar el resultado remoto.'); }
  if (!zipRes.ok) throw new LabError(502, 'No se pudo descargar el resultado remoto.');
  const zip = await readLimited(zipRes, MAX_ZIP_BYTES);
  let masks: MaskOut[];
  try { masks = await masksFromZip(zip); } catch (error) { deps.log?.({ event: 'zip_rejected', predictionId, reason: (error as Error).name }); throw new LabError(502, 'El resultado remoto no tiene el formato esperado.'); }
  deps.log?.({ event: 'prediction_succeeded', predictionId, masks: masks.length });
  return { status: 'succeeded', masks };
}

export async function cancelPrediction(deps: LabDeps, predictionId: string): Promise<void> {
  try { await deps.fetch(`${API}/predictions/${predictionId}/cancel`, { method: 'POST', headers: headers(deps), redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) }); } catch { /* mejor esfuerzo */ }
}

/* ── Acceso, tope y firma de la predicción (decisiones puras, probables sin Deno) ───────────────────────────────────────────── */
export interface AccessInput { flag: string | undefined; token: string; userId: string | null; tenantId: string | null; allowList: string | undefined }
// Devuelve null si se permite, o el error a responder. Falla cerrado: sin lista de clínicas autorizadas nadie entra.
export function checkAccess(i: AccessInput): LabError | null {
  if (i.flag !== '1') return new LabError(503, 'El motor remoto del laboratorio está desactivado.');
  if (!i.token) return new LabError(503, 'El motor remoto no está configurado.');
  const allowed = String(i.allowList ?? '').split(',').map((v) => v.trim().toLowerCase()).filter(Boolean);
  if (!allowed.length) return new LabError(503, 'El motor remoto no tiene clínicas autorizadas.');
  // Siempre la persona titular (su id es el de la clínica). «*» abre el motor a cualquier titular; sin «*», sólo a los ids listados.
  if (!i.userId || !i.tenantId || i.userId !== i.tenantId) return new LabError(403, 'Sólo la persona titular de la clínica puede usar este motor.');
  if (!allowed.includes('*') && !allowed.includes(i.tenantId.toLowerCase())) return new LabError(403, 'Esta cuenta no está autorizada para usar este motor.');
  return null;
}
export function parseHourlyLimit(raw: string | undefined | null): number {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 && n <= 100 ? n : 20;
}
// Tope global por hora (todas las clínicas juntas): protege el saldo de Replicate cuando el motor está abierto a cualquier titular.
export function parseGlobalHourlyLimit(raw: string | undefined | null): number {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 && n <= 1000 ? n : 100;
}
async function hmacHex(secret: string, text: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(text)));
  return Array.from(sig, (b) => b.toString(16).padStart(2, '0')).join('');
}
// Vincula la predicción a la clínica que la creó: status/cancel sólo funcionan con la firma que devolvió start.
export const signPrediction = (secret: string, predictionId: string, tenantId: string) => hmacHex(secret, `radiograph-sam-lab:${tenantId}:${predictionId}`);
export async function verifyPrediction(secret: string, predictionId: string, tenantId: string, ticket: unknown): Promise<void> {
  const expected = await signPrediction(secret, predictionId, tenantId);
  const got = typeof ticket === 'string' ? ticket : '';
  let diff = expected.length ^ got.length;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ (got.charCodeAt(i) || 0);
  if (diff !== 0) throw new LabError(403, 'Esa predicción no pertenece a esta clínica.');
}
