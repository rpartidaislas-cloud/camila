// Núcleo del PILOTO CERRADO de análisis radiográfico especializado (función radiograph-specialist-pilot).
//
// Qué hace: analiza una imagen de PRUEBA (sin datos de pacientes) con Claude, con un prompt por modalidad guardado en el servidor, y
// devuelve señales candidatas DESCRIPTIVAS para la persona profesional. No diagnostica, no guarda nada (ni imagen ni salida) y no escribe
// en ninguna tabla. La imagen sale a un tercero (Anthropic), por eso el handler exige bandera, clave, lista de clínicas, titularidad,
// confirmación explícita y topes por hora. Todo lo de red se inyecta (`deps.fetch`) para probarlo sin Internet. Sin tipos especiales:
// corre igual en Deno y en Node.
import { RADIOGRAPH_MODEL, RADIOGRAPH_TIMEOUT_MS } from "./radiograph-claude.ts";
import { findForbiddenDeep, findForbiddenToken } from "./radiograph-specialist-filter.ts";
import { MODALITIES, MODALITY_LABELS, SPECIALIST_PROMPTS, isPlaceholder } from "./radiograph-specialist-prompts.ts";
import type { Modality } from "./radiograph-specialist-prompts.ts";

export class PilotError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.name = "PilotError"; this.status = status; }
}

export const ANTHROPIC_URL = "https://api.anthropic.com/v1/messages";
export const ANTHROPIC_VERSION = "2023-06-01";
// Con esfuerzo alto y 4000 tokens la respuesta quedaba cortada (stop_reason max_tokens): el razonamiento consume parte del tope. El JSON final es pequeño; el resto es margen.
export const MAX_TOKENS = 8000;
export const PILOT_EFFORT = "medium";
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_BASE64_CHARS = Math.ceil(MAX_IMAGE_BYTES / 3) * 4;
export const MAX_BODY_CHARS = MAX_BASE64_CHARS + 2000;
// El navegador espera 120 s: el servidor corta antes para responder con un error claro. Nunca más que la constante compartida.
export const PILOT_TIMEOUT_MS = Math.min(RADIOGRAPH_TIMEOUT_MS, 110_000);
export const NOTICE = "Señales candidatas por confirmar por el profesional. No es un diagnóstico ni un informe clínico. Piloto cerrado sin aprobación clínica ni regulatoria; solo imágenes de prueba.";
export const REJECTED_MESSAGE = "La salida no cumplió las reglas de lenguaje y no se muestra.";
export const PLACEHOLDER_MESSAGE = "Esta modalidad aún no está disponible en el piloto.";
// El mensaje de usuario es FIJO: ningún texto del cliente llega al modelo.
export const userText = (modality: Modality): string => `Modalidad indicada: ${MODALITY_LABELS[modality]}. Describe la imagen siguiendo las reglas del sistema.`;

export const SPECIALIST_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["schema", "modality", "imageQuality", "qualityNote", "observations", "limitations"],
  properties: {
    schema: { type: "integer", enum: [1] },
    modality: { type: "string", enum: [...MODALITIES] },
    imageQuality: { type: "string", enum: ["usable", "limited", "unusable"] },
    qualityNote: { type: "string", description: "Límite de la imagen, máximo 400 caracteres." },
    observations: {
      type: "array",
      description: "Máximo 10 señales descriptivas por confirmar; vacío si la imagen no es utilizable.",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "location", "seen", "toConfirm"],
        properties: {
          id: { type: "string", pattern: "^r([1-9]|10)$" },
          location: { type: "string", description: "Pieza (número FDI) o región, máximo 80 caracteres." },
          seen: { type: "string", description: "Qué se ve, en términos descriptivos, máximo 400 caracteres." },
          toConfirm: { type: "string", description: "Qué debe comprobar el profesional, máximo 300 caracteres." },
        },
      },
    },
    limitations: { type: "array", description: "Máximo 6 límites del análisis, de 200 caracteres cada uno.", items: { type: "string" } },
  },
} as const;

/* ── Acceso, topes y validación de la solicitud ───────────────────────────────────────────────── */
export interface AccessInput { flag: string | undefined; apiKey: string; userId: string | null; tenantId: string | null; allowList: string | undefined }
// Ids autorizados. «*» NO se admite: si aparece, se descarta (la lista queda vacía y nadie entra).
export function parseAllowList(raw: string | undefined | null): string[] {
  const list = String(raw ?? "").split(",").map((v) => v.trim().toLowerCase()).filter(Boolean);
  return list.includes("*") ? [] : list;
}
// Devuelve null si se permite, o el error a responder. Falla cerrado.
export function checkAccess(i: AccessInput): PilotError | null {
  if (i.flag !== "1") return new PilotError(503, "El piloto de análisis radiográfico está desactivado.");
  if (!i.apiKey) return new PilotError(503, "El piloto de análisis radiográfico no está configurado.");
  const allowed = parseAllowList(i.allowList);
  if (!allowed.length) return new PilotError(503, "El piloto no tiene clínicas autorizadas.");
  if (!i.userId || !i.tenantId || i.userId !== i.tenantId) return new PilotError(403, "Sólo la persona titular de la clínica puede usar este piloto.");
  if (!allowed.includes(i.tenantId.toLowerCase())) return new PilotError(403, "Esta cuenta no está autorizada para usar este piloto.");
  return null;
}
export function parseHourlyLimit(raw: string | undefined | null): number {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 && n <= 50 ? n : 10;
}
export function parseGlobalHourlyLimit(raw: string | undefined | null): number {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 && n <= 200 ? n : 30;
}

export interface SpecialistRequest { modality: Modality; mime: "image/jpeg" | "image/png"; imageBase64: string; imageBytes: number }
const BODY_KEYS = ["modality", "imageBase64", "mime", "testImageConfirmed"];
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;
const startsWith = (b: Uint8Array, magic: number[]): boolean => magic.every((v, i) => b[i] === v);

function decodeBase64(text: string): Uint8Array {
  let binary: string;
  try { binary = atob(text); } catch { throw new PilotError(400, "La imagen no es base64 válida."); }
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

// Esquema exacto: cualquier campo extra (texto libre incluido) se rechaza.
export function parseBody(body: unknown): SpecialistRequest {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new PilotError(400, "Solicitud inválida.");
  const b = body as Record<string, unknown>;
  const keys = Object.keys(b);
  if (keys.length !== BODY_KEYS.length || !BODY_KEYS.every((k) => Object.hasOwn(b, k))) throw new PilotError(400, "Solicitud inválida.");
  if (b.testImageConfirmed !== true) throw new PilotError(400, "Falta confirmar que es una imagen de prueba, sin datos identificables de pacientes.");
  if (typeof b.modality !== "string" || !(MODALITIES as readonly string[]).includes(b.modality)) throw new PilotError(400, "Modalidad no válida.");
  if (b.mime !== "image/jpeg" && b.mime !== "image/png") throw new PilotError(400, "Usa una imagen JPEG o PNG.");
  const raw = typeof b.imageBase64 === "string" ? b.imageBase64 : "";
  if (!raw) throw new PilotError(400, "Falta la imagen.");
  if (raw.length > MAX_BASE64_CHARS) throw new PilotError(413, "La imagen es demasiado grande (máximo 5 MB).");
  if (!BASE64_RE.test(raw) || raw.length % 4 !== 0) throw new PilotError(400, "La imagen no es base64 válida (sin prefijo data:).");
  const bytes = decodeBase64(raw);
  if (bytes.length < 64) throw new PilotError(400, "La imagen está vacía o es demasiado pequeña.");
  if (bytes.length > MAX_IMAGE_BYTES) throw new PilotError(413, "La imagen es demasiado grande (máximo 5 MB).");
  const magicOk = b.mime === "image/jpeg" ? startsWith(bytes, [0xff, 0xd8, 0xff]) : startsWith(bytes, [0x89, 0x50, 0x4e, 0x47]);
  if (!magicOk) throw new PilotError(400, "El contenido no corresponde al tipo de imagen declarado.");
  return { modality: b.modality as Modality, mime: b.mime, imageBase64: raw, imageBytes: bytes.length };
}

// Prompt de la modalidad, o 503 si todavía es un marcador (sin llamar al proveedor).
export function promptFor(modality: Modality): string {
  const text = SPECIALIST_PROMPTS[modality];
  if (isPlaceholder(text)) throw new PilotError(503, PLACEHOLDER_MESSAGE);
  return text;
}

/* ── Anthropic ─────────────────────────────────────────────────────────────────────────────────── */
export function buildAnthropicBody(req: SpecialistRequest, system: string): Record<string, unknown> {
  return {
    model: RADIOGRAPH_MODEL,
    max_tokens: MAX_TOKENS,
    system,
    output_config: { effort: PILOT_EFFORT, format: { type: "json_schema", schema: SPECIALIST_SCHEMA } },
    messages: [{ role: "user", content: [
      { type: "image", source: { type: "base64", media_type: req.mime, data: req.imageBase64 } },
      { type: "text", text: userText(req.modality) },
    ] }],
  };
}

export interface PilotDeps {
  fetch: (input: string, init?: Record<string, unknown>) => Promise<Response>;
  apiKey: string;
  timeoutMs?: number;
  debug?: boolean; // diagnóstico: en un rechazo devuelve la palabra que coincidió (apagado por defecto)
  log?: (event: Record<string, unknown>) => void;
}

function mapUpstream(status: number): PilotError {
  // 502 (no 503): la imagen YA llegó al proveedor y el cliente debe marcar el aviso de privacidad.
  if (status === 401 || status === 403) return new PilotError(502, "El servicio de análisis no está configurado correctamente.");
  if (status === 429 || status === 529) return new PilotError(429, "El servicio de análisis está saturado. Intenta de nuevo en un momento.");
  return new PilotError(502, "El servicio de análisis no pudo completar la solicitud.");
}

// UNA sola llamada: sin reintentos (un reintento duplicaría el costo). Los errores del proveedor nunca se reenvían tal cual.
export async function callAnthropic(deps: PilotDeps, req: SpecialistRequest, system: string): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), deps.timeoutMs ?? PILOT_TIMEOUT_MS);
  let res: Response;
  try {
    res = await deps.fetch(ANTHROPIC_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-api-key": deps.apiKey, "anthropic-version": ANTHROPIC_VERSION },
      body: JSON.stringify(buildAnthropicBody(req, system)),
      redirect: "error",
      signal: controller.signal,
    });
  } catch (e) {
    const timedOut = (e as Error)?.name === "AbortError" || (e as Error)?.name === "TimeoutError";
    deps.log?.({ event: timedOut ? "provider_timeout" : "provider_network_error" });
    throw timedOut ? new PilotError(504, "El servicio de análisis no respondió a tiempo.") : new PilotError(502, "No se pudo contactar al servicio de análisis.");
  } finally { clearTimeout(timer); }
  if (!res.ok) { deps.log?.({ event: "provider_rejected", upstream: res.status }); throw mapUpstream(res.status); }
  let data: any;
  try { data = await res.json(); } catch { throw new PilotError(502, "El servicio de análisis respondió algo inesperado."); }
  if (data?.stop_reason === "max_tokens" || data?.stop_reason === "refusal") { deps.log?.({ event: "provider_stop", stopReason: String(data.stop_reason) }); throw new PilotError(502, "El servicio de análisis no pudo completar la respuesta." + (deps.debug ? " [motivo: " + String(data.stop_reason) + "]" : "")); }
  const text = Array.isArray(data?.content) ? data.content.filter((blk: any) => blk?.type === "text" && typeof blk.text === "string").map((blk: any) => blk.text).join("") : "";
  try { return JSON.parse(text); } catch { throw new PilotError(502, "La respuesta del servicio de análisis no tuvo el formato esperado." + (deps.debug ? " [motivo: json_no_valido, " + text.length + " caracteres]" : "")); }
}

/* ── Validación estricta de la salida ──────────────────────────────────────────────────────────── */
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const exactKeys = (o: Record<string, unknown>, keys: string[]): boolean => Object.keys(o).length === keys.length && keys.every((k) => Object.hasOwn(o, k));
const str = (v: unknown, min: number, max: number): v is string => typeof v === "string" && v.trim().length >= min && v.length <= max;
// Un texto más largo que el límite NO es un riesgo: se recorta en el último espacio (con «…») en lugar de descartar toda la salida. El filtro corre después, sobre el texto ya recortado.
const clip = (v: unknown, max: number): unknown => {
  if (typeof v !== "string" || v.length <= max) return v;
  const cut = v.slice(0, max - 1); const sp = cut.lastIndexOf(" ");
  return (sp > max * 0.6 ? cut.slice(0, sp) : cut).trimEnd() + "…";
};
const OBS_ID = /^r([1-9]|10)$/;

export interface SpecialistOutput {
  schema: 1; modality: Modality; imageQuality: "usable" | "limited" | "unusable"; qualityNote: string;
  observations: { id: string; location: string; seen: string; toConfirm: string }[]; limitations: string[];
}
// Devuelve la salida limpia (sólo los campos del esquema) o null si no cumple el esquema exacto, límites incluidos.
export function validateOutput(value: unknown, modality: Modality, why?: { code?: string }): SpecialistOutput | null {
  const fail = (code: string): null => { if (why) why.code = code; return null; };
  if (!isObj(value)) return fail("no_objeto");
  if (!exactKeys(value, ["schema", "modality", "imageQuality", "qualityNote", "observations", "limitations"])) return fail("claves");
  if (value.schema !== 1) return fail("schema");
  if (value.modality !== modality) return fail("modalidad");
  if (value.imageQuality !== "usable" && value.imageQuality !== "limited" && value.imageQuality !== "unusable") return fail("calidad");
  const qualityNote = clip(value.qualityNote, 400);
  if (!str(qualityNote, 0, 400)) return fail("nota_calidad");
  if (!Array.isArray(value.observations)) return fail("observaciones_tipo");
  if (value.observations.length > 10) return fail("observaciones_mas_de_10");
  const seenIds = new Set<string>();
  const observations: SpecialistOutput["observations"] = [];
  for (const o of value.observations) {
    if (!isObj(o) || !exactKeys(o, ["id", "location", "seen", "toConfirm"])) return fail("observacion_claves");
    if (typeof o.id !== "string" || !OBS_ID.test(o.id)) return fail("observacion_id");
    if (seenIds.has(o.id)) return fail("observacion_id_repetido");
    const location = clip(o.location, 80), seen = clip(o.seen, 400), toConfirm = clip(o.toConfirm, 300);
    if (!str(location, 1, 80)) return fail("observacion_ubicacion"); if (!str(seen, 1, 400)) return fail("observacion_visto"); if (!str(toConfirm, 1, 300)) return fail("observacion_confirmar");
    seenIds.add(o.id); observations.push({ id: o.id, location, seen, toConfirm });
  }
  if (!Array.isArray(value.limitations)) return fail("limites_tipo");
  if (value.limitations.length > 6) return fail("limites_mas_de_6");
  const limitations: string[] = [];
  for (const l0 of value.limitations) { const l = clip(l0, 200); if (!str(l, 1, 200)) return fail("limite_texto"); limitations.push(l); }
  return { schema: 1, modality, imageQuality: value.imageQuality, qualityNote, observations, limitations };
}

export type AnalysisResult = { ok: true; payload: Record<string, unknown> } | { ok: false; code: "output_rejected"; message: string; category: string; token?: string };

// Valida el esquema y aplica el filtro estricto. Nunca devuelve ni registra el texto rechazado: sólo la categoría.
export function finalize(raw: unknown, modality: Modality, debug = false): AnalysisResult {
  const why: { code?: string } = {};
  const output = validateOutput(raw, modality, why);
  if (!output) throw new PilotError(502, "La respuesta del servicio de análisis no tuvo el formato esperado." + (debug ? " [motivo: " + (why.code ?? "?") + "]" : ""));
  const category = findForbiddenDeep(output);
  if (category) return { ok: false, code: "output_rejected", message: REJECTED_MESSAGE, category, ...(debug ? { token: findForbiddenToken(output)?.token ?? "" } : {}) };
  return { ok: true, payload: { ok: true, ...output, notice: NOTICE, pilot: true } };
}

export async function analyze(deps: PilotDeps, req: SpecialistRequest): Promise<AnalysisResult> {
  const system = promptFor(req.modality);
  return finalize(await callAnthropic(deps, req, system), req.modality, deps.debug === true);
}
