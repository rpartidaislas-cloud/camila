// Voz de MILA con ElevenLabs (sin Deno ni red). La función mila-tts recibe TEXTO que MILA ya va a decir, lo manda a ElevenLabs y devuelve el audio.
// Nada se guarda: ni el texto ni el audio. El texto nunca se escribe en logs.
export const TTS_MAX_CHARS = 500;
export const TTS_MODEL_DEFAULT = "eleven_flash_v2_5"; // modelo de baja latencia; se puede cambiar con ELEVENLABS_MODEL
export const TTS_FORMAT_DEFAULT = "mp3_44100_64";
export const TTS_TIMEOUT_MS = 12_000;
// Topes por defecto (se ajustan con variables de entorno). Se cuentan PETICIONES y CARACTERES por clínica, peticiones por usuario y por hora, y ráfagas simultáneas.
export const TTS_TOPES_PREDETERMINADOS = { usuarioHora: 60, rafaga: 3, diario: 800, diarioCaracteres: 150000, mensual: 15000 };
const FORMATOS = /^(mp3_(22050_32|44100_32|44100_64|44100_96|44100_128|44100_192)|opus_48000_(32|64|96|128|192)|pcm_(16000|22050|24000|44100))$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const esUuid = (v) => typeof v === "string" && UUID.test(v);

// ───────── Números en español hablado ─────────
// Los modelos de voz leen mal las cifras en español (las dicen en otro idioma, por dígitos o con acentos raros). Antes de mandar el texto, las cifras se escriben con palabras.
const UNIDADES = ["cero", "uno", "dos", "tres", "cuatro", "cinco", "seis", "siete", "ocho", "nueve", "diez", "once", "doce", "trece", "catorce", "quince", "dieciséis", "diecisiete", "dieciocho", "diecinueve", "veinte", "veintiuno", "veintidós", "veintitrés", "veinticuatro", "veinticinco", "veintiséis", "veintisiete", "veintiocho", "veintinueve"];
const DECENAS = ["", "", "", "treinta", "cuarenta", "cincuenta", "sesenta", "setenta", "ochenta", "noventa"];
const CENTENAS = ["", "ciento", "doscientos", "trescientos", "cuatrocientos", "quinientos", "seiscientos", "setecientos", "ochocientos", "novecientos"];
const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
function hasta999(n) {
  if (n < 30) return UNIDADES[n];
  if (n < 100) { const d = Math.floor(n / 10), u = n % 10; return u ? `${DECENAS[d]} y ${UNIDADES[u]}` : DECENAS[d]; }
  if (n === 100) return "cien";
  const c = Math.floor(n / 100), r = n % 100; return r ? `${CENTENAS[c]} ${hasta999(r)}` : CENTENAS[c];
}
/** Entero 0–999 999 999 en palabras («mil quinientos veinte»). Fuera de rango devuelve los dígitos. */
export function enteroEnPalabras(n) {
  n = Math.floor(Number(n));
  if (!Number.isFinite(n) || n < 0 || n > 999999999) return String(n);
  if (n < 1000) return hasta999(n);
  if (n < 1000000) { const m = Math.floor(n / 1000), r = n % 1000; return `${m === 1 ? "mil" : `${hasta999(m)} mil`}${r ? ` ${hasta999(r)}` : ""}`; }
  const mm = Math.floor(n / 1000000), r = n % 1000000;
  return `${mm === 1 ? "un millón" : `${enteroEnPalabras(mm)} millones`}${r ? ` ${enteroEnPalabras(r)}` : ""}`;
}
// «uno» se vuelve «un/una» delante de un sustantivo («1 año» → «un año», «21 citas» → «veintiuna citas»). Es una heurística por terminación: puede fallar con palabras raras.
function conGenero(palabras, siguiente) {
  if (!/(^|\s)(uno|veintiuno)$/.test(palabras) || !siguiente) return palabras;
  const fem = (/(a|as|ión|iones|dad|dades)$/i.test(siguiente) && !/^(día|días|mapa|mapas|problema|problemas)$/i.test(siguiente)) || /^(vez|luz|cruz|tos|mano|manos|piel|sal)$/i.test(siguiente);
  return palabras.replace(/veintiuno$/, fem ? "veintiuna" : "veintiún").replace(/(^|\s)uno$/, (m, sp) => `${sp}${fem ? "una" : "un"}`);
}
const cifra = (digitos, siguiente) => conGenero(enteroEnPalabras(Number(digitos)), siguiente);
const sigPalabra = (t, desde) => (/^\s+([\p{L}]+)/u.exec(t.slice(desde)) || [])[1] || "";
const porDigitos = (d) => String(d).split("").map((x) => UNIDADES[Number(x)]).join(" ");
function decimalEnPalabras(ent, dec) {
  return `${enteroEnPalabras(Number(ent))} punto ${dec.length <= 2 ? enteroEnPalabras(Number(dec)) : porDigitos(dec)}`;
}
const fechaEnPalabras = (d, m, y) => `${enteroEnPalabras(Number(d))} de ${MESES[Number(m) - 1]}${y ? ` de ${enteroEnPalabras(y.length === 2 ? 2000 + Number(y) : Number(y))}` : ""}`;
const diaMesValido = (d, m) => Number(m) >= 1 && Number(m) <= 12 && Number(d) >= 1 && Number(d) <= 31;
const FRACCIONES = { "1/2": ["medio", "media"], "1/3": ["un tercio"], "2/3": ["dos tercios"], "1/4": ["un cuarto"], "3/4": ["tres cuartos"] };
// ¿Es un teléfono? Con «+»: 8–15 dígitos. Sin «+»: 10 dígitos seguidos, o 7–13 con separadores y al menos un grupo de 3+ dígitos (así «piezas 11 12 13 14» no se confunde).
function esTelefono(m) {
  const dig = m.replace(/\D/g, "").length, grupos = m.trim().replace(/^\+/, "").split(/[\s-]+/).filter(Boolean);
  if (m.trim().startsWith("+")) return dig >= 8 && dig <= 15;
  if (grupos.length === 1) return dig === 10;
  return dig >= 7 && dig <= 13 && grupos.some((g) => g.length >= 3);
}

/** Escribe con palabras las cifras de un texto en español: fechas, horas, dinero, porcentajes, fracciones, decimales, teléfonos, rangos y enteros. */
export function numerosAPalabras(texto) {
  let t = String(texto == null ? "" : texto);
  // Fechas: aaaa-mm-dd, dd/mm/aaaa, dd-mm-aaaa, dd/mm/aa
  t = t.replace(/(?<![\d/-])(\d{4})-(\d{1,2})-(\d{1,2})(?![\d/-])/g, (m, y, mo, d) => (diaMesValido(d, mo) ? fechaEnPalabras(d, mo, y) : m));
  t = t.replace(/(?<![\d/-])(\d{1,2})[/-](\d{1,2})[/-](\d{4}|\d{2})(?![\d/-])/g, (m, d, mo, y) => (diaMesValido(d, mo) ? fechaEnPalabras(d, mo, y) : m));
  // Fracciones comunes (1/2, 1/4, 3/4…) y día/mes sin año (15/03)
  t = t.replace(/(?<![\d/.,])(\d+[.,]\d+)\/(\d+)(?![\d/])/g, "$1 sobre $2"); // dosis «2.5/3 mg»: nunca se confunde con una fecha
  t = t.replace(/(?<![\d/.,])(\d{1,2})\/(\d{1,2})(?![\d/])/g, (m, a, b, off, all) => {
    const f = FRACCIONES[`${a}/${b}`];
    if (f) { if (f.length === 2) return /(a|as)$/i.test(sigPalabra(all, off + m.length)) ? f[1] : f[0]; return f[0]; }
    return Number(a) > Number(b) && diaMesValido(a, b) ? fechaEnPalabras(a, b, "") : m;
  });
  // Horas: rangos 9:00-10:30 y horas sueltas
  const hora = (h, mi) => `${enteroEnPalabras(Number(h))} ${Number(mi) === 0 ? "en punto" : (mi[0] === "0" ? `cero ${enteroEnPalabras(Number(mi))}` : enteroEnPalabras(Number(mi)))}`;
  t = t.replace(/(?<![\d:])([01]?\d|2[0-3]):([0-5]\d)\s?[-–]\s?([01]?\d|2[0-3]):([0-5]\d)(?![\d:])/g, (m, h1, m1, h2, m2) => `${hora(h1, m1)} a ${hora(h2, m2)}`);
  t = t.replace(/(?<![\d:])([01]?\d|2[0-3]):([0-5]\d)(?![\d:])/g, (m, h, mi) => hora(h, mi));
  // Dinero: $1,500.50 / $500 / $1.000 (si ya dice «pesos» no se repite)
  t = t.replace(/\$\s?(\d{1,3}(?:\.\d{3})+)(?![\d.,])/g, (m, n) => "$" + n.replace(/\./g, ""));
  t = t.replace(/\$\s?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?(?!\d)(\s+(?:pesos|mxn|mn)\b)?/gi, (m, ent, cts, ya) => {
    const n = Number(ent.replace(/,/g, "")), palabras = conGenero(enteroEnPalabras(n), "peso");
    if (ya) return `${palabras}${ya}`;
    const base = `${palabras}${n === 1 ? " peso" : n > 0 && n % 1000000 === 0 ? " de pesos" : " pesos"}`;
    return cts && Number(cts) > 0 ? `${base} con ${enteroEnPalabras(Number(cts.length === 1 ? cts + "0" : cts))} centavos` : base;
  });
  // Porcentajes
  t = t.replace(/(\d+)(?:\.(\d+))?\s?%/g, (m, n, dec) => `${dec ? decimalEnPalabras(n, dec) : enteroEnPalabras(Number(n))} por ciento`);
  // Teléfonos: solo los que lo parecen de verdad (ver esTelefono); el resto sigue como cifras normales
  t = t.replace(/(?<![\d.,])\+?\d[\d\s-]{4,}\d(?!\d|[.,]\d)/g, (m) => (esTelefono(m) ? `${m.trim().startsWith("+") ? "más " : ""}${porDigitos(m.replace(/\D/g, ""))}` : m));
  // Miles con punto solo cuando es claramente dinero: «1.000 pesos» (con «$» se resuelve antes, en la regla de dinero)
  t = t.replace(/(?<![\d.,])(\d{1,3}(?:\.\d{3})+)(?=\s+(?:pesos|mxn|mn)\b)/gi, (m, n) => n.replace(/\./g, ""));
  // Rangos 3-4 y 2.5-3 (solo entre cifras)
  const oper = (x) => (/[.,]/.test(x) ? decimalEnPalabras(...x.split(/[.,]/)) : cifra(x, ""));
  t = t.replace(/(?<![\d.,-])(\d+(?:[.,]\d{1,2})?)\s?[-–]\s?(\d+(?:[.,]\d{1,2})?)(?![\d.,-])/g, (m, a, b) => `${oper(a)} a ${oper(b)}`);
  // Miles con coma: 1,500
  t = t.replace(/(?<![\d.,])\d{1,3}(?:,\d{3})+(?![\d,]|\.\d)/g, (m, off, all) => cifra(m.replace(/,/g, ""), sigPalabra(all, off + m.length)));
  // Decimales con punto o con coma (1 o 2 decimales con coma: 2,5 mg): 3.5 / 2,5
  t = t.replace(/(?<![\d.,])(\d+)\.(\d+)(?!\d|\.\d)/g, (m, ent, dec) => decimalEnPalabras(ent, dec));
  t = t.replace(/(?<![\d.,])(\d{1,3}),(\d{1,2})(?![\d,]|\.\d)/g, (m, ent, dec) => decimalEnPalabras(ent, dec));
  // Negativos «-5»
  t = t.replace(/(^|\s)[-–−](?=\d)/g, "$1menos ");
  // Enteros sueltos: pegados a unidades (500mg) sí; pegados a otras letras (3D, B12) no
  t = t.replace(/(?<![\p{L}\d.,])\d+(?!\d|[.,]\d|(?!(?:mg|mcg|ml|kg|cm|mm|ui|g|l)(?![\p{L}\d]))\p{L})/gu, (m, off, all) => { const pegada = /\p{L}/u.test(all[off + m.length] || "") ? " " : ""; return (m.length > 9 ? porDigitos(m) : cifra(m, sigPalabra(all, off + m.length))) + pegada; });
  return t;
}

/** Deja el texto listo para hablarse: sin marcadores de herramientas, enlaces, markdown ni espacios sobrantes; tope de longitud sin cortar a media frase si se puede. */
export function limpiarTextoVoz(texto) {
  if (typeof texto !== "string") return "";
  let t = String(texto)
    .replace(/\|{2,}[A-Z_]*\s*(\{[\s\S]*?\})?/g, " ")
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/[*_`#>~]+/g, " ")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  t = numerosAPalabras(t).replace(/\s+/g, " ").trim();
  if (t.length > TTS_MAX_CHARS) {
    const corte = t.slice(0, TTS_MAX_CHARS);
    const fin = Math.max(corte.lastIndexOf(". "), corte.lastIndexOf("? "), corte.lastIndexOf("! "));
    t = (fin > TTS_MAX_CHARS * 0.5 ? corte.slice(0, fin + 1) : corte).trim();
  }
  return t;
}

const num = (v, d, min, max) => { const x = Number(v); return Number.isFinite(x) && x >= min && x <= max ? x : d; };
/** Ajustes desde variables de entorno. `voiceId` vacío = voz no configurada (la función responde 503 y el cliente usa la voz del navegador). */
export function ajustesVoz(env) {
  const g = (k) => (env && typeof env.get === "function" ? env.get(k) : env ? env[k] : "") || "";
  const voiceId = String(g("ELEVENLABS_VOICE_ID")).trim();
  const formato = String(g("ELEVENLABS_OUTPUT_FORMAT")).trim();
  return {
    voiceId: /^[A-Za-z0-9]{10,40}$/.test(voiceId) ? voiceId : "",
    model: String(g("ELEVENLABS_MODEL")).trim() || TTS_MODEL_DEFAULT,
    format: FORMATOS.test(formato) ? formato : TTS_FORMAT_DEFAULT,
    stability: num(g("ELEVENLABS_STABILITY"), 0.5, 0, 1), similarity: num(g("ELEVENLABS_SIMILARITY"), 0.75, 0, 1), speed: num(g("ELEVENLABS_SPEED"), 1.0, 0.7, 1.2),
  };
}
export function urlElevenLabs(a) {
  return `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(a.voiceId)}/stream?output_format=${encodeURIComponent(a.format)}`;
}
/** Cuerpo de la petición. `conIdioma` agrega language_code=es (algunos modelos lo rechazan: se reintenta sin él). */
export function cuerpoElevenLabs(texto, a, conIdioma = true, ctx = null) {
  const body = { text: texto, model_id: a.model, voice_settings: { stability: a.stability, similarity_boost: a.similarity, speed: a.speed } };
  if (conIdioma) body.language_code = "es";
  // Continuidad de entonación entre frases (parámetros oficiales de ElevenLabs). Sin contexto el cuerpo queda idéntico.
  if (ctx && typeof ctx.prev === "string" && ctx.prev) body.previous_text = ctx.prev;
  if (ctx && typeof ctx.next === "string" && ctx.next) body.next_text = ctx.next;
  return body;
}

export const TTS_CONTEXTO_MAX = 300;
/** Limpia el contexto de entonación que manda el celular: prev = últimos 300 caracteres, next = primeros 300; lo que no sea cadena se ignora. Devuelve null si no queda nada. */
export function contextoVoz(prev, next) {
  const p = limpiarTextoVoz(typeof prev === "string" ? prev : "").slice(-TTS_CONTEXTO_MAX).trim();
  const n = limpiarTextoVoz(typeof next === "string" ? next : "").slice(0, TTS_CONTEXTO_MAX).trim();
  if (!p && !n) return null;
  const ctx = {};
  if (p) ctx.prev = p;
  if (n) ctx.next = n;
  return ctx;
}

export function topesTts(env) {
  const g = (k) => (env && typeof env.get === "function" ? env.get(k) : env ? env[k] : "");
  const n = (v, d) => { const x = Number(v); return Number.isFinite(x) && x > 0 ? Math.floor(x) : d; };
  const d = TTS_TOPES_PREDETERMINADOS;
  return { usuarioHora: n(g("MILA_TTS_USER_HOURLY_LIMIT"), d.usuarioHora), rafaga: n(g("MILA_TTS_BURST_LIMIT"), d.rafaga), diario: n(g("MILA_TTS_DAILY_LIMIT"), d.diario),
    diarioCaracteres: n(g("MILA_TTS_DAILY_CHARS"), d.diarioCaracteres), mensual: n(g("MILA_TTS_MONTHLY_LIMIT"), d.mensual) };
}
/**
 * medidas: { usuarioHora, rafaga, diario, diarioCaracteres, mensual } (ya incluyen la petición actual, que se anota ANTES de llamar al proveedor).
 * Se rechaza cuando se SUPERA el tope (la petición actual cuenta). Devuelve { permitido, motivo, mensaje }.
 */
export function evaluarTopesTts(m, topes) {
  const texto = " Sigo respondiendo por texto.";
  if (m.rafaga > topes.rafaga) return { permitido: false, motivo: "rafaga", mensaje: "MILA está hablando demasiado rápido para tu cuenta." + texto };
  if (m.usuarioHora > topes.usuarioHora) return { permitido: false, motivo: "usuario", mensaje: "Se alcanzó tu límite de voz por hora." + texto };
  if (m.diario > topes.diario || m.diarioCaracteres > topes.diarioCaracteres) return { permitido: false, motivo: "diario", mensaje: "Se alcanzó el límite diario de voz de MILA." + texto };
  if (m.mensual > topes.mensual) return { permitido: false, motivo: "mensual", mensaje: "Se alcanzó el límite mensual de voz de MILA." + texto };
  return { permitido: true, motivo: "", mensaje: "" };
}

// ───────── Nombres de pacientes en el texto ─────────
// El texto sale a un tercero (ElevenLabs). Si MILA va a decir el nombre de un paciente de la clínica, debe venir con su paciente_id (y su autorización de IA).
const COMUNES = new Set(["Listo", "Hola", "Claro", "Perfecto", "Entendido", "Gracias", "Buenos", "Buenas", "Dias", "Tardes", "Noches", "Cita", "Citas", "Agenda", "Lunes", "Martes", "Miercoles", "Jueves", "Viernes", "Sabado", "Domingo", "Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre", "Sucursal", "Doctor", "Doctora", "Dra", "Dr", "Mila", "Para", "Quieres", "Confirmo", "Confirmar", "Cancelar", "Cotizacion", "Servicio", "Profesional", "Paciente", "Limpieza", "Consulta"]);
const sinAcentos = (t) => String(t || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
/** Palabras con inicial mayúscula (posibles nombres propios), sin acentos y en minúsculas, únicas y máximo 12. */
export function nombresPropios(texto) {
  const out = []; const vistos = new Set();
  for (const m of String(texto || "").matchAll(/(?<![\p{L}\p{N}])[A-ZÁÉÍÓÚÑ][a-záéíóúñü]{2,}(?![\p{L}\p{N}])/gu)) {
    const w = m[0], k = sinAcentos(w);
    if (COMUNES.has(w.normalize("NFD").replace(/[̀-ͯ]/g, "")) || vistos.has(k)) continue;
    vistos.add(k); out.push(k); if (out.length >= 12) break;
  }
  return out;
}
/** ¿Algún paciente de `filas` ({nombre, apellido}) tiene su nombre y su primer apellido (o todas las palabras de su nombre) en `tokens`? */
export function coincidePaciente(tokens, filas) {
  const set = new Set(tokens);
  for (const f of Array.isArray(filas) ? filas : []) {
    const nombre = sinAcentos(f && f.nombre).split(/\s+/).filter(Boolean), apellido = sinAcentos(f && f.apellido).split(/\s+/).filter(Boolean);
    if (!nombre.length || !nombre.every((w) => set.has(w))) continue;
    if (apellido.length ? set.has(apellido[0]) : nombre.length >= 2) return true;
  }
  return false;
}

/** 1 crédito de IA por cada 500 caracteres (mínimo 1). */
export const creditosTts = (chars) => Math.max(1, Math.ceil((Number(chars) || 1) / 500));

/** Códigos que el cliente entiende para decidir si deja de intentar con ElevenLabs un rato. */
export function codigoProveedor(status) {
  if (status === 401 || status === 403) return { http: 503, code: "tts_not_configured", error: "La voz de MILA no está disponible por ahora." };
  if (status === 402 || status === 429) return { http: 503, code: "tts_provider_quota", error: "La voz de MILA no está disponible por ahora." };
  return { http: 502, code: "tts_provider_error", error: "No se pudo generar la voz de MILA." };
}
