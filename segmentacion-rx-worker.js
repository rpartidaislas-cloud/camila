/* SMYL · Laboratorio de segmentación en radiografías · worker del modelo (SAM en este dispositivo).
 * La imagen llega como píxeles desde la página, se procesa aquí y NO sale del dispositivo: lo único que se descarga es el modelo
 * (una vez; el navegador lo conserva). Misma técnica que segmentacion-dental-worker.js: se codifica la imagen una vez y se
 * decodifican muchas indicaciones. Se admiten varias imágenes (variantes de contraste o recortes «acercar») por clave. */
import { env, SamModel, AutoProcessor, RawImage, Tensor } from 'https://cdn.jsdelivr.net/npm/@xenova/transformers@2.14.0';

env.allowLocalModels = false;
env.useBrowserCache = true;

const MODELS = ['Xenova/slimsam-77-uniform', 'Xenova/slimsam-50-uniform', 'Xenova/sam-vit-base'];
const MAX_IMAGES = 8;
let modelId = null;
let modelPromise = null;
let processorPromise = null;
const images = new Map(); // clave → { inputs, embeddings, width, height }

function progress(update) { self.postMessage({ type: 'progress', data: update || {} }); }

function loadModel(requested) {
  const wanted = MODELS.includes(requested) ? requested : MODELS[0];
  if (modelPromise && modelId === wanted) return Promise.all([modelPromise, processorPromise]);
  modelId = wanted; images.clear();
  modelPromise = SamModel.from_pretrained(wanted, { quantized: true, progress_callback: progress });
  processorPromise = AutoProcessor.from_pretrained(wanted, { progress_callback: progress });
  return Promise.all([modelPromise, processorPromise]);
}

// RGBA → RGB (el procesador espera 3 canales).
function rawImageFrom(rgba, width, height) {
  const rgb = new Uint8ClampedArray(width * height * 3);
  for (let i = 0, j = 0; i < rgba.length; i += 4, j += 3) { rgb[j] = rgba[i]; rgb[j + 1] = rgba[i + 1]; rgb[j + 2] = rgba[i + 2]; }
  return new RawImage(rgb, width, height, 3);
}

// SAM devuelve 3 máscaras candidatas por indicación. Se elige la que contiene los puntos positivos y ningún negativo, desempatando por la
// puntuación del modelo (que en radiografías no está bien calibrada, por eso la página mide además el consenso entre variantes).
function chooseCandidate(mask, scores, width, positives, negatives) {
  const count = scores.length;
  const hit = (candidate, p) => {
    const x = Math.max(0, Math.min(mask.width - 1, Math.round(p[0]))), y = Math.max(0, Math.min(mask.height - 1, Math.round(p[1])));
    return mask.data[(y * mask.width + x) * count + candidate] > 0;
  };
  let best = 0, bestRank = -Infinity, bestOwn = 0, bestForeign = 0;
  for (let candidate = 0; candidate < count; candidate += 1) {
    const own = positives.reduce((n, p) => n + (hit(candidate, p) ? 1 : 0), 0);
    const foreign = negatives.reduce((n, p) => n + (hit(candidate, p) ? 1 : 0), 0);
    const rank = Math.max(0, Math.min(1, scores[candidate] || 0)) + (own === positives.length ? 1 : own / Math.max(1, positives.length) - 1.5) - foreign * 0.5;
    if (rank > bestRank) { bestRank = rank; best = candidate; bestOwn = own; bestForeign = foreign; }
  }
  return { best, own: bestOwn, foreign: bestForeign };
}

self.onmessage = async (event) => {
  const message = event.data || {};
  try {
    if (message.type === 'load') {
      await loadModel(message.modelId);
      self.postMessage({ type: 'ready', requestId: message.requestId, data: { model: modelId } });
      return;
    }
    const [model, processor] = await loadModel(modelId || message.modelId);
    if (message.type === 'encode') {
      const started = performance.now();
      const image = rawImageFrom(new Uint8ClampedArray(message.rgba), message.width, message.height);
      const inputs = await processor(image);
      const embeddings = await model.get_image_embeddings(inputs);
      images.set(message.key, { inputs, embeddings, width: message.width, height: message.height });
      while (images.size > MAX_IMAGES) images.delete(images.keys().next().value);
      self.postMessage({ type: 'encoded', key: message.key, requestId: message.requestId, data: { elapsedMs: performance.now() - started } });
      return;
    }
    if (message.type === 'drop') { images.delete(message.key); self.postMessage({ type: 'dropped', requestId: message.requestId }); return; }
    if (message.type === 'reset') { images.clear(); self.postMessage({ type: 'reset_done', requestId: message.requestId }); return; }
    if (message.type === 'decode') {
      const entry = images.get(message.key);
      if (!entry) throw new Error('La imagen todavía no está preparada.');
      const positives = message.positives || [], negatives = message.negatives || [];
      const reshaped = entry.inputs.reshaped_input_sizes[0];
      // Los puntos llegan en píxeles de la imagen codificada; el modelo los espera en el espacio reescalado.
      const scaleX = reshaped[1] / entry.width, scaleY = reshaped[0] / entry.height;
      const prompts = positives.map((p) => ({ p, label: 1 })).concat(negatives.map((p) => ({ p, label: 0 })));
      const inputPoints = new Tensor('float32', prompts.flatMap((item) => [item.p[0] * scaleX, item.p[1] * scaleY]), [1, 1, prompts.length, 2]);
      const inputLabels = new Tensor('int64', prompts.map((item) => BigInt(item.label)), [1, 1, prompts.length]);
      const started = performance.now();
      const outputs = await model({ ...entry.embeddings, input_points: inputPoints, input_labels: inputLabels });
      const masks = await processor.post_process_masks(outputs.pred_masks, entry.inputs.original_sizes, entry.inputs.reshaped_input_sizes);
      const raw = RawImage.fromTensor(masks[0][0]);
      const scores = Array.from(outputs.iou_scores.data);
      const choice = chooseCandidate(raw, scores, raw.width, positives, negatives);
      const binary = new Uint8Array(raw.width * raw.height), count = scores.length;
      for (let pixel = 0; pixel < binary.length; pixel += 1) binary[pixel] = raw.data[pixel * count + choice.best] > 0 ? 1 : 0;
      self.postMessage({ type: 'decoded', key: message.key, requestId: message.requestId,
        data: { mask: binary.buffer, width: raw.width, height: raw.height, scores, chosen: choice.best, own: choice.own, foreign: choice.foreign, elapsedMs: performance.now() - started } }, [binary.buffer]);
      return;
    }
    throw new Error('Acción desconocida.');
  } catch (error) {
    self.postMessage({ type: 'error', requestId: message.requestId, data: { message: error && error.message ? error.message : String(error) } });
  }
};
