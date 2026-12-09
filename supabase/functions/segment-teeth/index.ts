// supabase/functions/segment-teeth/index.ts
//
// VERSIÓN 9 -- GPT Image 2 reemplaza al SAM 3 generalista de Replicate.
// GPT produce una máscara binaria alineada con el recorte; esta función la
// convierte de forma determinista en componentes individuales, calcula cajas,
// conserva la notación FDI y publica exactamente el mismo contrato `masks` que
// ya consumen la simulación pública y el editor clínico.
//
// Uso:
//   { imageUrl, casoId, tenantId, target: "tooth" }  <- default, como antes
//   { imageUrl, casoId, tenantId, target: "gum" }    <- encía visible
//   { imageUrl, casoId, tenantId, target: "treatment" } <- dientes maxilares + encía asociada
//
// Para "gum" NO se asigna notación FDI (no aplica), solo se numeran por
// índice y se guardan en una columna separada (segmentacion_encia) para
// no pisar la segmentación de dientes ya guardada.

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { requireUser } from "../_shared/auth.ts";
import { isAllowedImageSource, parseAllowedHostSuffixes, readBodyWithLimit } from "../_shared/request-safety.ts";
import {
  checkAndConsumeLimit,
  checkLimitPorIpProspecto,
  checkLimitSinConsumir,
} from "../_shared/limits.ts";
import { makeCors } from "../_shared/cors.ts";
import { actorCanAccessCase } from "../_shared/patient-scope.ts";
import { permisoIA, respuestaIAnegada } from "../_shared/privacy.ts";
import { decode as decodeImage, Image } from "https://deno.land/x/imagescript@1.2.17/mod.ts";
import {
  calculateGptCanvas,
  calculateOutputSize,
  cropBitmapToSource,
  extractMaskComponents,
} from "./mask-utils.ts";

const OPENAI_API_KEY = Deno.env.get("OPENAI_API_KEY") || "";
const OPENAI_SEGMENTATION_MODEL =
  Deno.env.get("OPENAI_SEGMENTATION_MODEL") || "gpt-image-2-2026-04-21";
const configuredQuality = (Deno.env.get("OPENAI_SEGMENTATION_QUALITY") || "medium").toLowerCase();
const OPENAI_SEGMENTATION_QUALITY = ["low", "medium", "high"].includes(configuredQuality)
  ? configuredQuality
  : "medium";
const configuredTimeout = Number(Deno.env.get("OPENAI_SEGMENTATION_TIMEOUT_MS") || "120000");
const OPENAI_SEGMENTATION_TIMEOUT_MS = Number.isFinite(configuredTimeout)
  ? Math.max(30_000, Math.min(150_000, configuredTimeout))
  : 120_000;
// SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY las inyecta Supabase sola en toda
// Edge Function; SB_URL / SB_SERVICE_ROLE_KEY son secrets manuales que
// existían en el proyecto viejo (el prefijo SUPABASE_ está reservado y no se
// puede definir a mano). Este archivo leía SOLO los manuales, que nunca se
// configuraron en el proyecto "Smyl" -- createClient recibía cadenas vacías
// y reventaba con "supabaseUrl is required" en cada llamada. No se notó
// antes porque hasta hace poco nada del flujo normal llamaba a esta función;
// ahora la composición de la simulación la usa en cada caso.
// Mismo orden de preferencia que _shared/auth.ts y _shared/limits.ts.
const SB_URL = Deno.env.get("SUPABASE_URL") || Deno.env.get("SB_URL") || "";
const SB_SERVICE_ROLE_KEY =
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || Deno.env.get("SB_SERVICE_ROLE_KEY") || "";
const STORAGE_BUCKET = "camila-masks";

const IOU_THRESHOLD = 0.3;

type Target = "tooth" | "gum" | "treatment";

interface Candidate {
  bbox: [number, number, number, number];
  pixelCount: number;
  fileData: Uint8Array;
  contentType: "image/svg+xml";
  fileExtension: "svg";
}

interface RegionMask {
  index: number;
  bbox: [number, number, number, number];
  pixelCount: number;
  maskUrl: string;
  maskPath: string;
  fdi: string | null;       // null siempre para "gum"
  parentFdi: string | null; // null siempre para "gum"
}

function promptParaTarget(target: Target): string {
  if (target === "treatment") {
    return [
      "Create a pixel-aligned binary semantic segmentation mask of ONLY the visible MAXILLARY teeth and the directly associated visible upper gingiva in the supplied smile photograph.",
      "This is a strict dental treatment edit region, not a mouth or face mask.",
      "Keep exactly the same canvas, crop, scale, perspective and position as the input.",
      "Output pure white (#FFFFFF) on every visible upper tooth crown and on visible upper gingiva immediately surrounding those teeth, including natural papillae and gingival margins.",
      "Output pure black (#000000) on lower teeth, lower gingiva, lips, tongue, oral cavity, skin, facial hair, nose, shadows, background and every other structure.",
      "Never include the upper or lower lip, even where its pink color resembles gingiva. Never include mandibular teeth or tissue.",
      "Do not invent, enlarge, straighten or reshape any structure. Do not create a smile design.",
      "Use flat solid fills: no texture, gradients, antialias haze, outlines, labels, symbols or explanatory text.",
    ].join(" ");
  }
  if (target === "gum") {
    return [
      "Create a pixel-aligned binary semantic segmentation mask of the visible gingiva in the supplied dental photograph.",
      "Keep exactly the same canvas, crop, scale, perspective and position as the input.",
      "Black padding may surround the photograph; keep that padding pure black and never segment it.",
      "Output pure white (#FFFFFF) only where visible pink gingival tissue exists and pure black (#000000) everywhere else.",
      "Exclude teeth, lips, tongue, skin, shadows, instruments and background.",
      "Use flat solid fills: no texture, gradients, antialias haze, outlines, labels, symbols or explanatory text.",
    ].join(" ");
  }
  return [
    "Create a pixel-aligned binary instance-style segmentation mask of every visible human tooth in the supplied dental photograph.",
    "If the image contains two side-by-side panels, preserve both panels exactly and segment each panel independently without moving or merging them across the center seam.",
    "Keep exactly the same canvas, crop, scale, perspective and tooth positions as the input.",
    "Black padding may surround the photograph; keep that padding pure black and never segment it.",
    "Output pure white (#FFFFFF) only on visible dental crown/enamel surfaces and pure black (#000000) everywhere else.",
    "Exclude gingiva, lips, tongue, skin, oral cavity, shadows, braces, instruments and background.",
    "Keep each visible tooth as an individually separated white component with a narrow black interproximal boundary at real tooth contacts.",
    "Do not invent, enlarge, straighten or reshape any tooth. Do not create a smile design.",
    "Use flat solid fills: no texture, gradients, colored regions, outlines, labels, symbols or explanatory text.",
  ].join(" ");
}

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value.replace(/\s+/g, ""));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

// Hosts desde los que se acepta descargar la imagen de entrada (por defecto solo Supabase Storage);
// se pueden añadir más con SEGMENT_TEETH_ALLOWED_HOSTS (lista separada por comas).
const SUFIJOS_IMAGEN_PERMITIDOS = parseAllowedHostSuffixes(Deno.env.get("SEGMENT_TEETH_ALLOWED_HOSTS"));
const UUID_CASO_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function loadSourceImage(imageUrl: string) {
  let bytes: Uint8Array;
  let mimeType = "image/jpeg";
  const dataMatch = imageUrl.match(/^data:([^;,]+)?(?:;charset=[^;,]+)?;base64,(.+)$/s);
  if (dataMatch) {
    mimeType = dataMatch[1] || mimeType;
    bytes = base64ToBytes(dataMatch[2]);
  } else {
    // Sin redirecciones (un 3xx podría llevar a un host interno) y con tope de tamaño.
    const response = await fetch(imageUrl, { redirect: "error" });
    if (!response.ok) throw new Error(`No se pudo leer la imagen dental (${response.status}).`);
    mimeType = (response.headers.get("content-type") || mimeType).split(";")[0];
    bytes = await readBodyWithLimit(response);
  }
  if (!mimeType.startsWith("image/") || !bytes.byteLength) {
    throw new Error("La entrada de segmentación no es una imagen válida.");
  }
  const decoded = await decodeImage(bytes);
  return { bytes, mimeType, width: decoded.width, height: decoded.height, decoded };
}

interface GptMaskResult {
  bytes: Uint8Array;
  maskWidth: number;
  maskHeight: number;
  sourceWidth: number;
  sourceHeight: number;
  inputWidth: number;
  inputHeight: number;
  sourceX: number;
  sourceY: number;
  padded: boolean;
  usage: unknown;
  providerRequestId: string | null;
  partialCount: number;
}

async function callOpenAIMask(
  imageUrl: string,
  target: Target,
  requestId: string,
  onProgress: (payload: Record<string, unknown>) => void,
): Promise<GptMaskResult> {
  const source = await loadSourceImage(imageUrl);
  const canvas = calculateGptCanvas(source.width, source.height);
  let inputBytes = source.bytes;
  let inputMimeType = source.mimeType;
  if (canvas.padded) {
    const paddedImage = new Image(canvas.width, canvas.height);
    paddedImage.fill(0x000000ff);
    paddedImage.composite(source.decoded, canvas.sourceX, canvas.sourceY);
    inputBytes = await paddedImage.encode(1);
    inputMimeType = "image/png";
  }
  const outputSize = calculateOutputSize(canvas.width, canvas.height);
  const form = new FormData();
  form.append("model", OPENAI_SEGMENTATION_MODEL);
  form.append(
    "image[]",
    new Blob([inputBytes], { type: inputMimeType }),
    inputMimeType === "image/png" ? "dental-input.png" : "dental-input.jpg",
  );
  form.append("prompt", promptParaTarget(target));
  form.append("quality", OPENAI_SEGMENTATION_QUALITY);
  form.append("size", outputSize.value);
  form.append("output_format", "png");
  form.append("background", "opaque");
  form.append("stream", "true");
  form.append("partial_images", "1");

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), OPENAI_SEGMENTATION_TIMEOUT_MS);
  const startedAt = performance.now();
  try {
    const response = await fetch("https://api.openai.com/v1/images/edits", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${OPENAI_API_KEY}`,
        Accept: "text/event-stream",
        "X-Client-Request-Id": requestId,
      },
      body: form,
      signal: controller.signal,
    });
    const providerRequestId = response.headers.get("x-request-id");
    if (!response.ok) {
      const raw = await response.text();
      let detail = raw;
      try { detail = JSON.parse(raw)?.error?.message || raw; } catch { /* respuesta no JSON */ }
      throw new Error(`OpenAI segmentation error ${response.status}: ${detail || "sin detalle"}`);
    }

    const contentType = (response.headers.get("content-type") || "").toLowerCase();
    let finalBase64 = "";
    let usage: unknown = null;
    let partialCount = 0;

    if (!contentType.includes("text/event-stream")) {
      const data = await response.json();
      finalBase64 = data?.data?.[0]?.b64_json || "";
      usage = data?.usage || null;
    } else if (response.body) {
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      const processBlock = (block: string) => {
        const dataText = block
          .split(/\r?\n/)
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.slice(5).trimStart())
          .join("\n");
        if (!dataText || dataText === "[DONE]") return;
        let event: any;
        try { event = JSON.parse(dataText); } catch { return; }
        if (event?.type === "image_edit.partial_image") {
          partialCount++;
          onProgress({
            event: "gpt_segmentation_progress",
            requestId,
            partialCount,
            elapsedMs: Math.round(performance.now() - startedAt),
          });
        } else if (event?.type === "image_edit.completed") {
          finalBase64 = event?.b64_json || finalBase64;
          usage = event?.usage || usage;
        }
      };
      while (true) {
        const { value, done } = await reader.read();
        buffer += decoder.decode(value || new Uint8Array(), { stream: !done });
        let separator: RegExpExecArray | null;
        while ((separator = /\r?\n\r?\n/.exec(buffer)) !== null) {
          const block = buffer.slice(0, separator.index);
          buffer = buffer.slice(separator.index + separator[0].length);
          processBlock(block);
        }
        if (done) break;
      }
      if (buffer.trim()) processBlock(buffer);
    }

    if (!finalBase64) throw new Error("OpenAI terminó la segmentación sin entregar una máscara final.");
    const bytes = base64ToBytes(finalBase64);
    const decoded = await decodeImage(bytes);
    console.log(JSON.stringify({
      event: "gpt_segmentation_success",
      requestId,
      target,
      model: OPENAI_SEGMENTATION_MODEL,
      quality: OPENAI_SEGMENTATION_QUALITY,
      sourceSize: `${source.width}x${source.height}`,
      inputCanvas: `${canvas.width}x${canvas.height}`,
      padded: canvas.padded,
      outputSize: `${decoded.width}x${decoded.height}`,
      partialCount,
      elapsedMs: Math.round(performance.now() - startedAt),
      usage,
      providerRequestId,
    }));
    return {
      bytes,
      maskWidth: decoded.width,
      maskHeight: decoded.height,
      sourceWidth: source.width,
      sourceHeight: source.height,
      inputWidth: canvas.width,
      inputHeight: canvas.height,
      sourceX: canvas.sourceX,
      sourceY: canvas.sourceY,
      padded: canvas.padded,
      usage,
      providerRequestId,
      partialCount,
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

function computeIoU(a: [number, number, number, number], b: [number, number, number, number]): number {
  const [ax, ay, aw, ah] = a;
  const [bx, by, bw, bh] = b;
  const interX1 = Math.max(ax, bx), interY1 = Math.max(ay, by);
  const interX2 = Math.min(ax + aw, bx + bw), interY2 = Math.min(ay + ah, by + bh);
  const interW = Math.max(0, interX2 - interX1), interH = Math.max(0, interY2 - interY1);
  const interArea = interW * interH;
  const unionArea = aw * ah + bw * bh - interArea;
  return unionArea === 0 ? 0 : interArea / unionArea;
}

// Nota: para "gum" esto casi no elimina nada -- las 9 islas de encía
// normalmente no se traslapan entre sí (son regiones separadas por los
// dientes), así que sobreviven todas. Es seguro reutilizar la misma
// función para ambos casos.
function applyNMS(candidates: Candidate[]): Candidate[] {
  const sorted = [...candidates].sort((a, b) => b.pixelCount - a.pixelCount);
  const kept: Candidate[] = [];
  for (const cand of sorted) {
    if (!kept.some((k) => computeIoU(cand.bbox, k.bbox) > IOU_THRESHOLD)) kept.push(cand);
  }
  return kept;
}

// Descarta detecciones que probablemente son VARIOS dientes fusionados en
// una sola caja (el modelo a veces no separa bien dientes muy juntos).
// Se detecta comparando el ancho contra la mediana de los demás -- un
// diente real no debería ser 2x+ más ancho que el resto. SOLO aplica a
// "tooth" -- la encía es naturalmente irregular y grande, no se filtra.
//
// AJUSTE v8: la mediana de ancho se calcula SOLO entre candidatos de
// tamaño "normal" (por encima de la mediana de píxeles), no entre TODOS.
// Antes, cuando había muchos fragmentos chiquitos de ruido, esos bajaban
// la mediana de ancho artificialmente y terminaban descartando dientes
// completos y normales por "parecer" demasiado anchos en la comparación.
function filtrarBlobsFusionados(candidates: Candidate[]): Candidate[] {
  if (candidates.length < 3) return candidates; // muy pocos datos para juzgar

  const pixelCounts = candidates.map((c) => c.pixelCount).sort((a, b) => a - b);
  const medianaPixeles = pixelCounts[Math.floor(pixelCounts.length / 2)];
  const referencia = candidates.filter((c) => c.pixelCount >= medianaPixeles);
  const anchosReferencia = referencia.map((c) => c.bbox[2]).sort((a, b) => a - b);
  if (anchosReferencia.length < 2) return candidates;

  const medianaAncho = anchosReferencia[Math.floor(anchosReferencia.length / 2)];
  const LIMITE = 2.2; // qué tanto más ancho que la mediana se tolera

  return candidates.filter((c) => c.bbox[2] <= medianaAncho * LIMITE);
}

// --- Mapeo FDI: SOLO se aplica cuando target === "tooth" ---
function assignFdiNotation(survivors: Candidate[]) {
  const width = Math.max(...survivors.map((m) => m.bbox[0] + m.bbox[2])) + 20;
  const midlineX = width / 2;

  const withCenters = survivors.map((m) => ({
    ...m,
    cx: m.bbox[0] + m.bbox[2] / 2,
    cy: m.bbox[1] + m.bbox[3] / 2,
    fdi: null as string | null,
    parentFdi: null as string | null,
  }));

  const sortedByY = [...withCenters].sort((a, b) => a.cy - b.cy);
  let maxGap = 0, splitAt = 0;
  for (let i = 1; i < sortedByY.length; i++) {
    const gap = sortedByY[i].cy - sortedByY[i - 1].cy;
    if (gap > maxGap) { maxGap = gap; splitAt = i; }
  }
  const upperRow = sortedByY.slice(0, splitAt);
  const lowerRow = sortedByY.slice(splitAt);

  // AJUSTE v8: antes se usaba un umbral FIJO (PRIMARY_PIXEL_THRESHOLD =
  // 450px) para decidir "diente principal" vs "fragmento" -- no se
  // adaptaba a fotos donde los dientes salen más chicos o más grandes en
  // píxeles (según el encuadre/distancia), así que dientes completos y
  // reales podían quedar mal clasificados como fragmentos. Ahora el
  // umbral es RELATIVO al tamaño típico de blob en ESTA fila de ESTA foto.
  function numberRow(row: typeof withCenters, quadRight: number, quadLeft: number) {
    const pixelCounts = row.map((m) => m.pixelCount).sort((a, b) => a - b);
    const medianaFila = pixelCounts.length ? pixelCounts[Math.floor(pixelCounts.length / 2)] : 0;
    const umbralPrimario = Math.max(80, medianaFila * 0.4);

    const primary = row.filter((m) => m.pixelCount >= umbralPrimario);
    const fragments = row.filter((m) => m.pixelCount < umbralPrimario);

    const right = primary.filter((m) => m.cx < midlineX).sort((a, b) => (midlineX - a.cx) - (midlineX - b.cx));
    const left = primary.filter((m) => m.cx >= midlineX).sort((a, b) => (a.cx - midlineX) - (b.cx - midlineX));

    right.forEach((m, i) => (m.fdi = `${quadRight}${i + 1}`));
    left.forEach((m, i) => (m.fdi = `${quadLeft}${i + 1}`));

    fragments.forEach((f) => {
      let nearest: typeof primary[0] | null = null;
      let minDist = Infinity;
      primary.forEach((p) => {
        const d = Math.hypot(f.cx - p.cx, f.cy - p.cy);
        if (d < minDist) { minDist = d; nearest = p; }
      });
      f.parentFdi = nearest ? (nearest as any).fdi : null;
    });

    return [...primary, ...fragments];
  }

  const upperResult = numberRow(upperRow, 1, 2);
  const lowerResult = numberRow(lowerRow, 4, 3);

  return [...upperResult, ...lowerResult];
}

// Para regiones continuas (encía o tratamiento) no hay FDI: se ordenan de
// izquierda a derecha sin aplicar lógica de piezas dentales.
function tagAsRegion(survivors: Candidate[]) {
  const sorted = [...survivors].sort((a, b) => a.bbox[0] - b.bbox[0]);
  return sorted.map((m) => ({ ...m, fdi: null as string | null, parentFdi: null as string | null }));
}

async function uploadAll(
  taggedMasks: Array<Candidate & { fdi: string | null; parentFdi: string | null }>,
  supabase: ReturnType<typeof createClient>,
  casoId: string,
  target: Target
): Promise<RegionMask[]> {
  const folder = casoId || `sin-caso-${Date.now()}`;
  const prefix = target === "gum" ? "gum_mask" : target === "treatment" ? "treatment_mask" : "mask";
  const masks: RegionMask[] = [];

  for (let i = 0; i < taggedMasks.length; i++) {
    const cand = taggedMasks[i];
    const path = `${folder}/${prefix}_${i}.${cand.fileExtension}`;

    const { error: uploadError } = await supabase.storage
      .from(STORAGE_BUCKET)
      .upload(path, cand.fileData, { contentType: cand.contentType, upsert: true });

    if (uploadError) {
      console.error(`Error subiendo ${path}:`, uploadError);
      continue;
    }

    // El bucket es privado -- esta función corre con el service role (se
    // salta RLS), así que puede firmar la URL aunque el cliente que la
    // recibe no tenga permiso directo sobre el objeto.
    const { data: signedUrlData, error: signError } = await supabase.storage
      .from(STORAGE_BUCKET)
      .createSignedUrl(path, 60 * 5);
    if (signError) {
      console.error(`Error firmando ${path}:`, signError);
      continue;
    }

    masks.push({
      index: i,
      bbox: cand.bbox,
      pixelCount: cand.pixelCount,
      maskUrl: signedUrlData.signedUrl,
      maskPath: path,
      fdi: cand.fdi,
      parentFdi: cand.parentFdi,
    });
  }

  return masks;
}

serve(async (req) => {
  const corsHeaders = { ...makeCors(req), "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-tenant-id, x-smyl-patient-id" };
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  // Falta de configuración, no del usuario: sin esto el fallo salía como
  // "supabaseUrl is required" o como un error crudo del proveedor a media
  // simulación, imposible de diagnosticar desde el celular de la doctora.
  const faltantes: string[] = [];
  if (!SB_URL || !SB_SERVICE_ROLE_KEY) faltantes.push("SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY");
  if (!OPENAI_API_KEY) faltantes.push("OPENAI_API_KEY");
  if (faltantes.length) {
    console.error("[segment-teeth] faltan secrets:", faltantes.join(", "));
    return new Response(
      JSON.stringify({ error: "La segmentación no está configurada en el servidor (falta " + faltantes.join(" y ") + "). Avisa a soporte." }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }

  // Esta función gasta créditos de GPT Image y escribe en camila_casos con el
  // service role (que se salta RLS). Sin esta verificación aceptaba cualquier
  // POST sin credenciales.
  const { user, tenantId: tenantIdSesion, response: authError } = await requireUser(req, corsHeaders);
  if (authError) return authError;

  // El simulador abierto desde el expediente dice de qué paciente es la foto: si negó la IA, no sale hacia el proveedor externo.
  const pacienteSimulador = req.headers.get("x-smyl-patient-id") || "";
  if (user && tenantIdSesion && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(pacienteSimulador)) {
    const negadaSimulador = respuestaIAnegada(await permisoIA(createClient(SB_URL, SB_SERVICE_ROLE_KEY), tenantIdSesion, pacienteSimulador));
    if (negadaSimulador) return new Response(JSON.stringify(negadaSimulador.body), { status: negadaSimulador.status, headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" } });
  }

  // La segmentación es un paso interno de UNA simulación. La generación
  // principal ya descuenta esa simulación del plan; volver a descontar por
  // cada máscara haría que un solo resultado consumiera tres usos. Aquí se
  // valida que el plan tenga cupo y se conserva el límite por IP, sin sumar
  // otro uso clínico. Un anónimo sin tenant mantiene el control estricto.
  const tenantHeaderProspecto = user ? null : req.headers.get("x-tenant-id");
  let limitCheck;
  if (tenantHeaderProspecto) {
    const porIp = await checkLimitPorIpProspecto(req, corsHeaders);
    limitCheck = porIp.allowed
      ? await checkLimitSinConsumir(tenantHeaderProspecto, corsHeaders)
      : porIp;
  } else if (!user) {
    limitCheck = await checkAndConsumeLimit(req, null, corsHeaders);
  } else {
    limitCheck = await checkLimitSinConsumir(tenantIdSesion, corsHeaders);
  }
  const { allowed, response: limitError } = limitCheck;
  if (!allowed) return limitError!;

  let body: any;
  try {
    body = await req.json();
  } catch {
    return new Response(JSON.stringify({ error: "El cuerpo de segmentación no es JSON válido." }), {
      status: 400,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  const { imageUrl, casoId, tenantId: tenantIdBody, target: targetRaw } = body || {};
  // Consentimiento expreso de IA capturado en pantalla (ver claude/index.ts). Con SMYL_REQUIRE_SIM_AI_CONSENT=true es obligatorio.
  const consentimientoIA = typeof body?.aiConsent === "string" && !Number.isNaN(Date.parse(body.aiConsent));
  console.log(JSON.stringify({ event: "simulation_ai_consent", fn: "segment-teeth", attested: consentimientoIA }));
  if (!consentimientoIA && Deno.env.get("SMYL_REQUIRE_SIM_AI_CONSENT") === "true") {
    return new Response(JSON.stringify({ error: "Falta confirmar que el paciente autorizó procesar sus fotos con IA.", code: "patient_ai_consent_missing" }), {
      status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
  const target: Target = targetRaw === "gum" || targetRaw === "treatment" ? targetRaw : "tooth";
  if (!imageUrl) {
    return new Response(JSON.stringify({ error: "imageUrl es requerido" }), {
      status: 400,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  // requireUser ya garantiza que hay una sesión real llegados a este punto.
  // tenantIdSesion mantiene unidos los casos creados por dueño y staff.
  const tenantId = tenantIdSesion || tenantIdBody || null;

  // La imagen solo puede venir como data URL de imagen o como https de un host permitido
  // (esta función corre con service role: no debe poder pedirle URLs internas).
  if (!isAllowedImageSource(imageUrl, SUFIJOS_IMAGEN_PERMITIDOS)) {
    return new Response(JSON.stringify({ error: "imageUrl no es una imagen permitida." }), {
      status: 400,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
  // Las máscaras se guardan en camila-masks/<casoId>/ con service role y upsert: el caso no puede ser
  // de otra clínica (ni, para un prospecto anónimo, un caso real de la clínica) o se pisarían sus máscaras.
  if (casoId !== undefined && casoId !== null && casoId !== "") {
    if (typeof casoId !== "string" || !UUID_CASO_RE.test(casoId)) {
      return new Response(JSON.stringify({ error: "casoId inválido." }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    const { data: casoExistente, error: casoExistenteError } = await createClient(SB_URL, SB_SERVICE_ROLE_KEY)
      .from("camila_casos")
      .select("id, tenant_id, es_prospecto, paciente_id, user_id")
      .eq("id", casoId)
      .maybeSingle();
    if (casoExistenteError) {
      return new Response(JSON.stringify({ error: "No se pudo verificar el caso. Intenta de nuevo." }), {
        status: 503,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    const ajeno = casoExistente && casoExistente.tenant_id !== tenantId;
    const realParaAnonimo = casoExistente && !user && casoExistente.es_prospecto !== true;
    // Esta función usa la llave de servicio (se salta la RLS): el alcance del caso (paciente / sucursal) se comprueba con la persona de la sesión.
    const sinAlcance = !!(casoExistente && !ajeno && user && tenantId &&
      !(await actorCanAccessCase(createClient(SB_URL, SB_SERVICE_ROLE_KEY), tenantId, user.id, casoExistente)));
    if (ajeno || realParaAnonimo || sinAlcance) {
      return new Response(JSON.stringify({ error: "Ese caso no está disponible para esta solicitud." }), {
        status: 403,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
  }
  const requestId = typeof body?.requestId === "string" && body.requestId.trim()
    ? body.requestId.trim().slice(0, 120)
    : crypto.randomUUID();
  const encoder = new TextEncoder();
  let clienteCerro = false;

  const responseStream = new ReadableStream<Uint8Array>({
    start(output) {
      // El espacio inicial y los keepalives posteriores son JSON válido como
      // whitespace. resp.json()/JSON.parse siguen funcionando, pero Safari ya
      // no mantiene una conexión completamente ociosa mientras GPT procesa.
      output.enqueue(encoder.encode(" \n"));
      const heartbeat = setInterval(() => {
        if (!clienteCerro) {
          try { output.enqueue(encoder.encode(" \n")); } catch { /* conexión cerrada */ }
        }
      }, 8_000);

      const work = (async () => {
        try {
          console.log(JSON.stringify({
            event: "gpt_segmentation_attempt",
            requestId,
            target,
            model: OPENAI_SEGMENTATION_MODEL,
            quality: OPENAI_SEGMENTATION_QUALITY,
          }));
          const gptMask = await callOpenAIMask(imageUrl, target, requestId, (progress) => {
            console.log(JSON.stringify(progress));
            if (!clienteCerro) {
              try { output.enqueue(encoder.encode(" \n")); } catch { /* conexión cerrada */ }
            }
          });
          const decodedMask = await decodeImage(gptMask.bytes);
          const sourceMask = cropBitmapToSource(
            gptMask.maskWidth,
            gptMask.maskHeight,
            decodedMask.bitmap,
            gptMask.inputWidth,
            gptMask.inputHeight,
            gptMask.sourceX,
            gptMask.sourceY,
            gptMask.sourceWidth,
            gptMask.sourceHeight,
          );
          const allCandidates = extractMaskComponents(
            sourceMask.width,
            sourceMask.height,
            sourceMask.bitmap,
            gptMask.sourceWidth,
            gptMask.sourceHeight,
          ) as Candidate[];
          if (!allCandidates.length) {
            throw new Error("GPT no separó ningún componente dental utilizable.");
          }

          const survivors = applyNMS(allCandidates);
          const survivorsFiltrados = target === "tooth" ? filtrarBlobsFusionados(survivors) : survivors;
          if (!survivorsFiltrados.length) {
            throw new Error("GPT no dejó componentes dentales válidos después del control geométrico.");
          }
          const tagged = target === "tooth" ? assignFdiNotation(survivorsFiltrados) : tagAsRegion(survivorsFiltrados);
          const supabase = createClient(SB_URL, SB_SERVICE_ROLE_KEY);
          const masks = await uploadAll(tagged, supabase, casoId, target);
          if (masks.length !== tagged.length) {
            throw new Error("No fue posible publicar todas las máscaras dentales generadas.");
          }

          // La región de tratamiento es efímera y sólo protege una generación;
          // no sustituye las segmentaciones clínicas persistentes del caso.
          if (casoId && tenantId && target !== "treatment") {
            const columnaDestino = target === "gum" ? "segmentacion_encia" : "segmentacion";
            const { error: dbError } = await supabase
              .from("camila_casos")
              .update({
                [columnaDestino]: {
                  masks,
                  generatedAt: new Date().toISOString(),
                  provider: "openai",
                  model: OPENAI_SEGMENTATION_MODEL,
                },
              })
              .eq("id", casoId)
              .eq("tenant_id", tenantId);
            if (dbError) console.error(`Error guardando segmentación (${target}):`, dbError);
          }

          const payload = {
            requestId,
            target,
            masks,
            count: masks.length,
            totalDetectedBeforeNMS: allCandidates.length,
            provider: "openai",
            model: OPENAI_SEGMENTATION_MODEL,
            quality: OPENAI_SEGMENTATION_QUALITY,
            providerRequestId: gptMask.providerRequestId,
          };
          console.log(JSON.stringify({
            event: "gpt_segmentation_delivery",
            requestId,
            target,
            count: masks.length,
            totalDetectedBeforeNMS: allCandidates.length,
          }));
          if (!clienteCerro) output.enqueue(encoder.encode(JSON.stringify(payload)));
        } catch (err) {
          console.error(`[segment-teeth] ${requestId} error procesando la segmentación GPT:`, err);
          const message = (err as Error)?.name === "AbortError"
            ? "La segmentación dental con GPT tardó más del límite permitido."
            : "La segmentación dental con GPT no produjo una máscara utilizable. Intenta nuevamente sin repetir tus fotografías.";
          if (!clienteCerro) {
            try {
              output.enqueue(encoder.encode(JSON.stringify({
                error: message,
                errorCode: "GPT_SEGMENTATION_FAILED",
                requestId,
              })));
            } catch { /* conexión cerrada */ }
          }
        } finally {
          clearInterval(heartbeat);
          if (!clienteCerro) {
            try { output.close(); } catch { /* conexión cerrada */ }
          }
        }
      })();

      (globalThis as any).EdgeRuntime?.waitUntil?.(work);
    },
    cancel() {
      clienteCerro = true;
    },
  });

  return new Response(responseStream, {
    headers: {
      ...corsHeaders,
      "Cache-Control": "no-cache, no-store",
      "Content-Type": "application/json; charset=utf-8",
      "X-Accel-Buffering": "no",
      "Access-Control-Expose-Headers": "x-smyl-request-id, x-smyl-provider, x-smyl-model",
      "X-SMYL-Request-Id": requestId,
      "X-SMYL-Provider": "openai",
      "X-SMYL-Model": OPENAI_SEGMENTATION_MODEL,
    },
  });
});
