// SMYL · Simulador de sonrisa, fase 3: análisis previo de la foto («entender»).
// Lógica pura, sin red ni base de datos: define el contrato con el modelo, arma la solicitud, valida y normaliza lo que contesta.
// El modelo SOLO describe lo visible con incertidumbre; las decisiones (bloquear, avisar, qué agregar al prompt) viven en el cliente
// (smyl-case-rules.js) con una tabla fija. Nada de texto libre del modelo llega al prompt de imagen ni a la pantalla.
// Sin `x as y` en imports ni parámetros desestructurados: el empaquetador del panel de Supabase no los admite.

export const CASE_ANALYSIS_ACTION = 'analyze_smile_case_v1';
export const CASE_ANALYSIS_CONTRACT = 'analyze_smile_case_v1';
export const CASE_ANALYSIS_REASON = 'analisis_previo';
export const CASE_ANALYSIS_DEFAULT_MODEL = 'claude-opus-5-5';
export const CASE_ANALYSIS_DEFAULT_DAILY_CAP = 300;
export const CASE_ANALYSIS_MAX_TOKENS = 2000;
export const CASE_ANALYSIS_TIMEOUT_MS = 60000;
export const CASE_ANALYSIS_BETA = 'server-side-fallback-2026-07-01';
export const CASE_ANALYSIS_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
// Anthropic admite hasta 5 MB por imagen; en base64 son ~6.99 M de caracteres. El recorte dental ya viene reducido: más que esto no es un recorte.
export const CASE_ANALYSIS_MAX_BASE64 = 6900000;
export const CASE_ANALYSIS_CONSENT_VERSION = 'sim-consent-v2';
export const CASE_ANALYSIS_MAX_CONCURRENT = 3;
export const CASE_ANALYSIS_PER_MINUTE = 10;
export const CASE_ANALYSIS_CAPABILITIES_ACTION = 'smile_case_capabilities';

export const STATES = ['detected', 'not_observed', 'uncertain'];
export const PHOTO_USABLE = ['yes', 'no', 'uncertain'];
export const PHOTO_PROBLEMS = ['none', 'no_teeth_visible', 'blurry', 'too_dark', 'too_far', 'profile_view', 'not_dental', 'lips_cover_teeth', 'other'];
export const VIEWS = ['frontal_smile', 'intraoral_retracted', 'lateral', 'other'];
export const APPLIANCE_TYPES = ['none', 'brackets_metal', 'brackets_ceramic', 'aligners', 'retainer', 'lingual', 'unknown'];
export const CROWDING_LEVELS = ['none', 'mild', 'marked', 'unknown'];
const ELEMENTOS = ['spaces_or_possible_missing', 'single_dark_tooth', 'possible_restorations', 'gum_appearance_concern', 'possible_child_dentition'];

const CONFIANZA = { type: 'number', description: 'Confidence from 0 to 1 that this reading is correct for this photograph.' };
const objeto = (propiedades) => ({ type: 'object', additionalProperties: false, required: Object.keys(propiedades), properties: propiedades });
const elemento = (extra) => objeto({ state: { type: 'string', enum: STATES }, ...(extra || {}), confidence: CONFIANZA });

// Esquema de salida estructurada. Sin minimum/maximum (no los admite la salida estructurada): los límites se aplican en normalizarAnalisis.
export const CASE_ANALYSIS_SCHEMA = objeto({
  photo: objeto({
    usable: { type: 'string', enum: PHOTO_USABLE },
    problem: { type: 'string', enum: PHOTO_PROBLEMS },
    confidence: CONFIANZA,
  }),
  view: { type: 'string', enum: VIEWS },
  upper_front_teeth_visible: objeto({
    count: { type: 'integer', description: 'Number of upper front teeth clearly visible, from 0 to 6.' },
    confidence: CONFIANZA,
  }),
  orthodontic_appliance: elemento({ type: { type: 'string', enum: APPLIANCE_TYPES } }),
  spaces_or_possible_missing: elemento(),
  single_dark_tooth: elemento(),
  possible_restorations: elemento(),
  gum_appearance_concern: elemento(),
  possible_child_dentition: elemento(),
  crowding: elemento({ level: { type: 'string', enum: CROWDING_LEVELS } }),
});

export const CASE_ANALYSIS_SYSTEM = [
  'You describe ONLY what is visible in this single photograph so that an aesthetic illustration of a smile can be adapted to it.',
  'You do not diagnose, you do not name diseases, you do not recommend treatment and you do not estimate age.',
  'Use "uncertain" whenever the photograph does not allow a clear statement. Report a confidence from 0 to 1 for every element.',
  'A visible space between teeth does not confirm a missing tooth. A dark tooth does not confirm any treatment. The visible dentition does not confirm the age of the person.',
  'If the image is not a dental or smile photograph, or the teeth cannot be seen well enough, say so in the photo field.',
  'Answer only with the requested JSON.',
].join(' ');

export const CASE_ANALYSIS_USER_TEXT = 'Describe only what is visible in this photograph, using the required JSON format.';

// Solicitud a Anthropic. NO lleva tool_choice forzado (Opus 5.5 lo rechaza con 400), ni thinking, ni temperature.
export function cuerpoAnalisis(modelo, mimeType, imageBase64) {
  return {
    model: modelo,
    max_tokens: CASE_ANALYSIS_MAX_TOKENS,
    system: CASE_ANALYSIS_SYSTEM,
    messages: [{
      role: 'user',
      content: [
        { type: 'image', source: { type: 'base64', media_type: mimeType, data: imageBase64 } },
        { type: 'text', text: CASE_ANALYSIS_USER_TEXT },
      ],
    }],
    output_config: { effort: 'low', format: { type: 'json_schema', schema: CASE_ANALYSIS_SCHEMA } },
    fallbacks: 'default',
  };
}

export function modeloAnalisis(env) {
  const v = env && typeof env.get === 'function' ? env.get('SMYL_CASE_ANALYSIS_MODEL') : null;
  return typeof v === 'string' && /^[A-Za-z0-9._-]{3,80}$/.test(v.trim()) ? v.trim() : CASE_ANALYSIS_DEFAULT_MODEL;
}

// Bandera de apagado: solo el texto "false" lo desactiva. Por defecto activo.
export function analisisHabilitado(env) {
  const v = env && typeof env.get === 'function' ? env.get('SMYL_CASE_ANALYSIS_ENABLED') : null;
  return !(typeof v === 'string' && v.trim().toLowerCase() === 'false');
}

// Valida la imagen que llega para el análisis. Devuelve { ok, base64, mimeType } o { ok:false }.
export function imagenAnalisisValida(imageBase64, mimeType) {
  const mime = typeof mimeType === 'string' ? mimeType : 'image/jpeg';
  const base64 = typeof imageBase64 === 'string' ? imageBase64.replace(/^data:[^;]+;base64,/, '') : '';
  if (!base64 || base64.length > CASE_ANALYSIS_MAX_BASE64 || !CASE_ANALYSIS_MIME_TYPES.includes(mime)) return { ok: false };
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64.slice(0, 4096))) return { ok: false };
  return { ok: true, base64: base64, mimeType: mime };
}

// Limitador de llamadas en curso por clave (p. ej. por persona). En memoria del isolate: frena ráfagas simultáneas, no sustituye al tope diario.
export function crearLimitadorConcurrencia(max) {
  const enCurso = new Map();
  return {
    tomar: function (clave) {
      const n = enCurso.get(clave) || 0;
      if (n >= max) return false;
      enCurso.set(clave, n + 1);
      return true;
    },
    soltar: function (clave) {
      const n = (enCurso.get(clave) || 0) - 1;
      if (n > 0) enCurso.set(clave, n); else enCurso.delete(clave);
    },
    enCurso: function (clave) { return enCurso.get(clave) || 0; },
  };
}

// Tope diario por clínica. Valor inválido o negativo → el predeterminado.
export function topeDiarioAnalisis(env) {
  const crudo = env && typeof env.get === 'function' ? env.get('SMYL_CASE_ANALYSIS_DAILY_CAP') : null;
  if (crudo === null || crudo === undefined || String(crudo).trim() === '') return CASE_ANALYSIS_DEFAULT_DAILY_CAP;
  const n = Number(crudo);
  return Number.isInteger(n) && n >= 0 && n <= 1000000 ? n : CASE_ANALYSIS_DEFAULT_DAILY_CAP;
}

const enumOr = (valor, lista, otro) => (typeof valor === 'string' && lista.includes(valor) ? valor : otro);
const esObjeto = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
function confianza(valor) {
  const n = Number(valor);
  if (typeof valor === 'boolean' || valor === null || valor === '' || !Number.isFinite(n)) return 0;
  return Math.round(Math.min(1, Math.max(0, n)) * 100) / 100;
}

function elementoNormalizado(crudo) {
  const c = esObjeto(crudo) ? crudo : {};
  return { state: enumOr(c.state, STATES, 'uncertain'), confidence: confianza(c.confidence) };
}

// Devuelve el análisis limpio (solo claves y valores del contrato) o null si no tiene la forma esperada.
// Un valor fuera de lista no se rechaza: se lleva al lado prudente («uncertain», «other», «unknown») para que nunca invente un hallazgo.
export function normalizarAnalisis(crudo) {
  if (!esObjeto(crudo)) return null;
  const necesarios = ['photo', 'view', 'upper_front_teeth_visible', 'orthodontic_appliance', 'crowding', ...ELEMENTOS];
  if (necesarios.some((k) => !(k in crudo))) return null;
  if (!esObjeto(crudo.photo) || !esObjeto(crudo.upper_front_teeth_visible) || !esObjeto(crudo.orthodontic_appliance) || !esObjeto(crudo.crowding)) return null;
  if (ELEMENTOS.some((k) => !esObjeto(crudo[k]))) return null;

  const cuenta = Number(crudo.upper_front_teeth_visible.count);
  const aparatoBase = elementoNormalizado(crudo.orthodontic_appliance);
  let tipo = enumOr(crudo.orthodontic_appliance.type, APPLIANCE_TYPES, 'unknown');
  if (aparatoBase.state === 'not_observed') tipo = 'none';
  else if (aparatoBase.state === 'detected' && tipo === 'none') tipo = 'unknown';

  const salida = {
    photo: {
      usable: enumOr(crudo.photo.usable, PHOTO_USABLE, 'uncertain'),
      problem: enumOr(crudo.photo.problem, PHOTO_PROBLEMS, 'other'),
      confidence: confianza(crudo.photo.confidence),
    },
    view: enumOr(crudo.view, VIEWS, 'other'),
    upper_front_teeth_visible: {
      count: Number.isFinite(cuenta) && typeof crudo.upper_front_teeth_visible.count === 'number' ? Math.min(6, Math.max(0, Math.round(cuenta))) : 0,
      confidence: Number.isFinite(cuenta) && typeof crudo.upper_front_teeth_visible.count === 'number' ? confianza(crudo.upper_front_teeth_visible.confidence) : 0,
    },
    orthodontic_appliance: { state: aparatoBase.state, type: tipo, confidence: aparatoBase.confidence },
    crowding: { ...elementoNormalizado(crudo.crowding), level: enumOr(crudo.crowding.level, CROWDING_LEVELS, 'unknown') },
  };
  for (const k of ELEMENTOS) salida[k] = elementoNormalizado(crudo[k]);
  return salida;
}

// Interpreta la respuesta de Anthropic. Devuelve { analyzed, reason?, analysis? }.
// reason: 'refusal' (el modelo no quiso), 'invalid' (incompleta o fuera de contrato), 'error' (sin respuesta).
export function interpretarRespuestaAnalisis(cData) {
  if (!esObjeto(cData)) return { analyzed: false, reason: 'error' };
  if (cData.stop_reason === 'refusal') return { analyzed: false, reason: 'refusal' };
  if (cData.stop_reason === 'max_tokens') return { analyzed: false, reason: 'invalid' };
  if (cData.stop_reason !== 'end_turn' && cData.stop_reason !== 'stop_sequence') return { analyzed: false, reason: 'invalid' };
  const bloques = Array.isArray(cData.content) ? cData.content : [];
  const texto = bloques.find((b) => esObjeto(b) && b.type === 'text' && typeof b.text === 'string');
  if (!texto) return { analyzed: false, reason: 'invalid' };
  let crudo;
  try { crudo = JSON.parse(texto.text); } catch { return { analyzed: false, reason: 'invalid' }; }
  const analysis = normalizarAnalisis(crudo);
  return analysis ? { analyzed: true, analysis } : { analyzed: false, reason: 'invalid' };
}
