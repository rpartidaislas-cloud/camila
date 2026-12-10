// Filtro de salida ESTRICTO del piloto de análisis radiográfico especializado (radiograph-specialist-pilot).
//
// Si CUALQUIER cadena de la salida coincide con alguna regla, se rechaza TODA la salida (nunca se «limpia» ni se muestra a medias).
// Dos capas:
//  (a) FORBIDDEN_CLAIM: copia literal del regex de radiograph-contracts.ts (línea 44). Ese archivo no se toca; una prueba
//      (tests/radiograph-specialist-pilot.test.mjs) verifica que esta copia sea idéntica.
//  (b) Lista ampliada por categorías (entidades, normalidad, atenuantes, pronóstico/riesgo, tratamiento/indicación, urgencia,
//      etiquetas ortodónticas, vía aérea, calidad de tratamiento), derivada de las fichas de docs/evidencia/.
// Decisiones de alcance (documentadas en docs/PILOTO_ANALISIS_RADIOGRAFICO.md):
//  - Se busca con límite de palabra al inicio (\b) para no chocar con palabras que sólo CONTIENEN el término; los prefijos
//    (p. ej. «fractur», «tumor») cubren sus derivados a propósito. «normal» sí se rechaza; «anormal/anormalidad» TAMBIÉN
//    (es un juicio de normalidad); «normalmente» no.
//  - Falla cerrado: puede rechazar frases inocuas (p. ej. «restauración clase II» por la etiqueta ortodóntica). Es preferible.
//  - Sólo cubre español (más lo que ya cubre FORBIDDEN_CLAIM en inglés). No es una garantía de cumplimiento de ninguna norma.

const FORBIDDEN_CLAIM = /(diagnos|confirmad|confirmed|confirm[ao]\b|certeza|certain|certitud|definitiv|definite|inequivoc|unequivocal|sin duda|without doubt|concluyente|conclusive|patognomon|pathognomon|seguro de|es una caries|is a caries)/;
const forbidden = (v: unknown): boolean => FORBIDDEN_CLAIM.test(String(v).normalize("NFKD").toLowerCase().replace(/[\u0300-\u036f\u00ad\u200b-\u200f\u2060-\u2064\ufeff]/g, ""));

export const normalizeForFilter = (v: unknown): string => String(v).normalize("NFKD").toLowerCase().replace(/[\u0300-\u036f\u00ad\u200b-\u200f\u2060-\u2064\ufeff]/g, "");

// Espacios y guiones se unifican para que «sin  hallazgos» o «sin-hallazgos» no escapen de las reglas con espacio.
const squash = (s: string): string => s.replace(/[\s\u00a0_-]+/g, " ");

export const FORBIDDEN_CATEGORIES: ReadonlyArray<readonly [string, RegExp]> = [
  ["normalidad", /\b(normal(es|idad)?|anormal(es|idad|idades)?|san[oa]s?|sin hallazgos|sin (patolog|alteracion|anomalia|lesion)|dentro de (la )?norma|fuera de (la )?norma|dentro de limites normales)\b|\bsin (patolog|alteracion|anomalia|lesion)/],
  ["atenuantes", /(compatibles? con|consistentes? con|\bsugier|\bsugir|\bsugerent|\bsugestiv|\bindicativ|\bprobable|\bprobablemente|no se descarta|posible (caries|lesion|patolog|fractur|absceso|quiste|reabsorcion|infeccion))/],
  ["entidades", /\b(periodontitis|gingivitis|pericoronitis|periimplantitis|osteitis|osteomielitis|pulpitis|absceso|granuloma|quiste|quistic|tumor|neoplas|carcinoma|ameloblastoma|odontoma|reabsorcion|fractur|caries\b|carios[oa]|necrosis|displasia|patolog)/],
  ["pronostico/riesgo", /(\bpronostic|\briesgo)/],
  ["tratamiento/indicacion", /(\btratamiento|\brecomend|\brecomiend|\bindicad[oa]s?\b|\bindicacion|\brequier[ae]n?\b|\brequeri|\bderivar\b|\bderivacion|\bsolicit|repetir (la )?(toma|radiograf)|\bcbct|\btomograf|estudios? complementari|\bextraccion|\bexodoncia|\bendodoncia|\bretratamiento)/],
  ["urgencia", /(\burgen|\bprioridad|\bemergencia|atencion inmediata)/],
  ["etiquetas ortodonticas", /(\bclase (iii|ii|i|1|2|3)\b|\bbiprotrus|\bretrognat|\bprognat|\bdolicofacial|\bmesofacial|\bbraquifacial|\bhiperdivergent|\bhipodivergent)/],
  ["via aerea", /(\badenoid|\bapnea|\bamigdal)/],
  ["calidad del tratamiento", /(\bsobreextend|\bsubobtur|\bsobreobtur|\bsubextend|\bobturacion (deficiente|corta|adecuada|incompleta|defectuosa|correcta|insuficiente|excesiva))/],
  // Añadidas tras la revisión: nombres de entidades/enfermedad no cubiertos, dudas, seguimiento e inglés.
  ["entidades (ampliación)", /(\blesion|\binfecc|\binflamac|\benfermedad|\bmalign|\bbenign|\bcancer|\bmetasta|\bcariad|\banquilosis|\bdescalcific)/],
  ["dudas/sospecha", /(\bsospech|\bposiblemente|\bquiza|\btal vez|\bpudiera tratarse|\bpodria tratarse)/],
  ["seguimiento", /(\bseguimiento|radiografia de control|\bcontrol radiograf)/],
  ["posicion/erupcion/nervio", /(\bimpactad|\bretenid|\bsemi ?incluid|\b(pieza|diente|molar|canino|premolar)s? incluid|\b(mesio|disto|linguo|vestibulo|buco)angul|\bpell\b|\bgregory|\bwinter\b|\bnervi|\bparestesi|\ben contacto con)/],
  ["ingles", /\b(abscess|cyst|lesions?|healthy|recommend\w*|treatment|findings?|normal|diagnos\w*|caries|tumou?r|infection|infected|fracture|extraction|suspicious|likely|probable|possible|consistent with|suggest\w*)\b/],
];

// Devuelve el NOMBRE de la categoría que coincide (nunca el texto), o null si la cadena es aceptable.
export function findForbidden(text: unknown): string | null {
  const plain = normalizeForFilter(text);
  if (forbidden(text)) return "FORBIDDEN_CLAIM";
  const flat = squash(plain);
  if (forbidden(flat)) return "FORBIDDEN_CLAIM"; // «sin  duda» o «sin\nduda» no escapan por los espacios
  for (const [name, re] of FORBIDDEN_CATEGORIES) if (re.test(flat)) return name;
  return null;
}

// Recorre todas las cadenas (valores) de la salida. Devuelve la primera categoría encontrada o null.
export function findForbiddenDeep(value: unknown, depth = 0): string | null {
  if (depth > 8) return "estructura";
  if (typeof value === "string") return findForbidden(value);
  if (Array.isArray(value)) { for (const item of value) { const hit = findForbiddenDeep(item, depth + 1); if (hit) return hit; } return null; }
  if (value && typeof value === "object") { for (const item of Object.values(value)) { const hit = findForbiddenDeep(item, depth + 1); if (hit) return hit; } return null; }
  return null;
}

// SOLO diagnóstico (modo apagado por defecto): devuelve la categoría y la palabra concreta que coincidió (≤30 caracteres, normalizada), no la frase.
export function findForbiddenToken(value: unknown, depth = 0): { category: string; token: string } | null {
  if (depth > 8) return null;
  if (typeof value === "string") {
    const category = findForbidden(value);
    if (!category) return null;
    const flat = squash(normalizeForFilter(value));
    const re = category === "FORBIDDEN_CLAIM" ? FORBIDDEN_CLAIM : (FORBIDDEN_CATEGORIES.find(([n]) => n === category)?.[1]);
    const m = re ? new RegExp(re.source, re.flags.replace("g", "")).exec(flat) : null;
    return { category, token: (m ? m[0] : "").slice(0, 30) };
  }
  const items = Array.isArray(value) ? value : (value && typeof value === "object" ? Object.values(value) : []);
  for (const item of items) { const hit = findForbiddenToken(item, depth + 1); if (hit) return hit; }
  return null;
}
