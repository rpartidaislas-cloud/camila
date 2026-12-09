// Sugerencia de material con IA (función material-suggest), sin Deno ni red. La IA SOLO sugiere: el doctor revisa y confirma en pantalla.
// A la IA viaja únicamente el nombre (y categoría / tipo de consulta) del servicio y la lista de insumos (nombre y unidad): nada del paciente, la cita, la nota, el profesional ni costos.
export const MATERIAL_SUGGEST_FEATURE = "material_suggest";
export const MAX_ITEMS_ENVIADOS = 200;
export const MAX_RENGLONES = 12;
export const MAX_CANTIDAD = 50;
export const TOPES_MATERIAL_PREDETERMINADOS = { diario: 40, mensual: 400 };
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const esUuid = (v) => typeof v === "string" && UUID_RE.test(v);

function entero(valor, predeterminado) {
  const n = Math.floor(Number(valor));
  return Number.isFinite(n) && n > 0 ? n : predeterminado;
}
export function topesMaterialDeEntorno(env) {
  return {
    diario: entero(env.get("MATERIAL_SUGGEST_DAILY_LIMIT"), TOPES_MATERIAL_PREDETERMINADOS.diario),
    mensual: entero(env.get("MATERIAL_SUGGEST_MONTHLY_LIMIT"), TOPES_MATERIAL_PREDETERMINADOS.mensual),
  };
}
export function evaluarTopeMaterial(usoDiario, usoMensual, topes) {
  if (usoDiario >= topes.diario) return { permitido: false, periodo: "diario", mensaje: `Tu clínica llegó al límite diario de ${topes.diario} sugerencias de material con IA. Podrás continuar mañana o pedir que se amplíe el límite.` };
  if (usoMensual >= topes.mensual) return { permitido: false, periodo: "mensual", mensaje: `Tu clínica llegó al límite mensual de ${topes.mensual} sugerencias de material con IA. Pide que se amplíe el límite para continuar.` };
  return { permitido: true };
}

// Fármacos, anestésicos y medicamentos: no se mandan a la IA ni se sugieren cantidades de ellos (la dosis es decisión del doctor).
const FARMACO_RE = /anest[eé]s|lidoca|articaina|articaína|mepivaca|bupivaca|prilocaina|prilocaína|septocaine|xilocaina|xilocaína|carbocaina|epinefrina|adrenalina|amoxicil|ibuprofen|naproxen|paracetamol|ketorolac|diclofenac|clindamicin|metronidazol|azitromicin|dexametasona|antibi[oó]tic|analg[eé]sic|antiinflamator|medicamento|f[aá]rmaco|sedante|midazolam|tramadol/i;
export const esFarmaco = (it) => FARMACO_RE.test(`${it?.item_name || ""} ${it?.category || ""}`);

const limpiar = (s, max) => String(s ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

// Filas de smyl_inventory_snapshot (de UNA ubicación) → lista que se manda a la IA: existencia utilizable > 0, sin fármacos, por nombre, máx. 200.
// Devuelve solo los campos necesarios; el índice de la IA es la posición en este arreglo.
export function prepararInventario(rows) {
  const vistos = new Set();
  const out = [];
  for (const r of Array.isArray(rows) ? rows : []) {
    if (!r || !esUuid(r.item_id) || vistos.has(r.item_id)) continue;
    const disponible = Number(r.usable_on_hand ?? r.on_hand);
    if (!Number.isFinite(disponible) || disponible <= 0) continue;
    if (esFarmaco(r)) continue;
    const name = limpiar(r.item_name, 120);
    if (!name) continue;
    vistos.add(r.item_id);
    out.push({ item_id: r.item_id, name, unit: limpiar(r.unit, 30) });
  }
  out.sort((a, b) => a.name.localeCompare(b.name, "es"));
  return out.slice(0, MAX_ITEMS_ENVIADOS);
}

export const MATERIAL_SYSTEM = `Eres un asistente de una clínica dental. Sugieres qué insumos de consumo del inventario de la clínica suelen usarse en un procedimiento dental. Es solo una SUGERENCIA que el doctor revisa y corrige.
Reglas:
- Elige SOLO insumos de la lista que se te da, indicando su número (índice). No inventes insumos ni índices.
- Cantidades razonables para UN procedimiento, en la unidad que aparece en la lista.
- No sugieras anestésicos, medicamentos ni fármacos, ni cantidades ni dosis de ellos, aunque aparezcan en la lista.
- Máximo ${MAX_RENGLONES} renglones. Sin repetir insumos.
- Si ningún insumo de la lista aplica con seguridad, devuelve la lista vacía.`;

// Sin maxItems/minimum: los structured outputs no aceptan restricciones de arreglos ni de rango (la API rechaza el esquema); el tope se aplica en leerSugerencia.
export const MATERIAL_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["items"],
  properties: {
    items: {
      type: "array",
      description: `Insumos sugeridos (máximo ${MAX_RENGLONES}), solo de la lista, o vacío si ninguno aplica.`,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["index", "quantity"],
        properties: {
          index: { type: "integer", description: "Número del insumo en la lista." },
          quantity: { type: "number", description: `Cantidad para un procedimiento, mayor que 0 y de hasta ${MAX_CANTIDAD}, en la unidad de la lista.` },
        },
      },
    },
  },
};

// Texto para la IA: solo servicio (nombre, categoría, tipo de consulta) e insumos (nombre y unidad). Nada del paciente ni costos.
export function construirTextoMaterial(servicio, items) {
  const lineas = [`Procedimiento: ${limpiar(servicio?.name, 100)}`];
  if (limpiar(servicio?.category, 50)) lineas.push(`Categoría: ${limpiar(servicio.category, 50)}`);
  if (limpiar(servicio?.consulta_tipo, 30)) lineas.push(`Tipo de consulta: ${limpiar(servicio.consulta_tipo, 30)}`);
  lineas.push("", "Insumos disponibles (índice. nombre — unidad):");
  items.forEach((it, i) => lineas.push(`${i}. ${it.name}${it.unit ? ` — ${it.unit}` : ""}`));
  return lineas.join("\n");
}

// Texto JSON de la IA → [{ item_id, quantity }] validado: índice dentro de la lista, sin duplicados, cantidad > 0 y ≤ 50 con 3 decimales; lo inválido se descarta.
// null si la respuesta no es JSON con la forma esperada (error de la IA); [] si no hubo renglones válidos.
export function leerSugerencia(text, items) {
  let raw;
  try { raw = JSON.parse(String(text || "")); } catch { return null; }
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.items)) return null;
  const usados = new Set();
  const out = [];
  for (const r of raw.items) {
    if (out.length >= MAX_RENGLONES) break;
    if (!r || typeof r !== "object") continue;
    const i = r.index, q = r.quantity;
    if (typeof i !== "number" || !Number.isInteger(i) || i < 0 || i >= items.length || usados.has(i)) continue;
    if (typeof q !== "number" || !Number.isFinite(q)) continue;
    const cantidad = Math.round(q * 1000) / 1000;
    if (!(cantidad > 0) || cantidad > MAX_CANTIDAD) continue;
    usados.add(i);
    out.push({ item_id: items[i].item_id, quantity: cantidad });
  }
  return out;
}
