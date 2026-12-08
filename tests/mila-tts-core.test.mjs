// Voz de MILA (ElevenLabs): reglas puras de limpieza de texto, ajustes, topes y errores del proveedor.
import test from "node:test";
import assert from "node:assert/strict";
import { TTS_MAX_CHARS, limpiarTextoVoz, ajustesVoz, urlElevenLabs, cuerpoElevenLabs, contextoVoz, topesTts, evaluarTopesTts, creditosTts, codigoProveedor, esUuid, nombresPropios, coincidePaciente } from "../supabase/functions/_shared/mila-tts-core.mjs";

test("limpia el texto: sin marcadores de herramientas, enlaces, markdown ni caracteres de control", () => {
  assert.equal(limpiarTextoVoz("Listo, **Ana**. Mira https://x.com/a?b=1 y `esto`\n\n  gracias"), "Listo, Ana . Mira y esto gracias");
  assert.equal(limpiarTextoVoz("Te busco horarios |||SUGERIR_HORARIOS{\"servicio\":\"x\"} ok"), "Te busco horarios ok");
  assert.equal(limpiarTextoVoz(null), ""); assert.equal(limpiarTextoVoz("   \u0000\u0007 "), "");
});

test("acota el texto sin pasarse del tope y corta de preferencia al final de una frase", () => {
  const frase = "Esta es una frase de prueba para la voz. ";
  const largo = frase.repeat(30);
  const t = limpiarTextoVoz(largo);
  assert.ok(t.length <= TTS_MAX_CHARS); assert.ok(t.endsWith("."), "corta en un punto");
  assert.equal(limpiarTextoVoz("x".repeat(2000)).length, TTS_MAX_CHARS);
});

test("ajustes: la voz solo es válida con un id alfanumérico; formato y velocidad fuera de rango usan los predeterminados", () => {
  assert.equal(ajustesVoz({}).voiceId, ""); assert.equal(ajustesVoz({ ELEVENLABS_VOICE_ID: "no es un id!" }).voiceId, "");
  const a = ajustesVoz({ ELEVENLABS_VOICE_ID: "AbCdEf1234567890xYz", ELEVENLABS_OUTPUT_FORMAT: "mp3_raro", ELEVENLABS_SPEED: "9" });
  assert.equal(a.voiceId, "AbCdEf1234567890xYz"); assert.equal(a.format, "mp3_44100_64"); assert.equal(a.speed, 1.0); assert.equal(a.model, "eleven_flash_v2_5");
  assert.equal(ajustesVoz({ ELEVENLABS_VOICE_ID: "AbCdEf1234567890xYz", ELEVENLABS_MODEL: "eleven_multilingual_v2", ELEVENLABS_SPEED: "1.1", ELEVENLABS_OUTPUT_FORMAT: "mp3_44100_128" }).model, "eleven_multilingual_v2");
  const conGet = ajustesVoz({ get: (k) => ({ ELEVENLABS_VOICE_ID: "AbCdEf1234567890xYz" })[k] }); assert.equal(conGet.voiceId, "AbCdEf1234567890xYz");
});

test("la URL y el cuerpo hacia ElevenLabs: ruta de streaming con el id codificado, idioma español y reintento sin idioma", () => {
  const a = ajustesVoz({ ELEVENLABS_VOICE_ID: "AbCdEf1234567890xYz" });
  assert.equal(urlElevenLabs(a), "https://api.elevenlabs.io/v1/text-to-speech/AbCdEf1234567890xYz/stream?output_format=mp3_44100_64");
  const con = cuerpoElevenLabs("Hola", a, true), sin = cuerpoElevenLabs("Hola", a, false);
  assert.equal(con.language_code, "es"); assert.equal("language_code" in sin, false); assert.equal(con.text, "Hola"); assert.equal(con.model_id, "eleven_flash_v2_5");
  assert.ok(con.voice_settings.stability >= 0 && con.voice_settings.speed >= 0.7);
});

test("texto que no es cadena no se convierte en «[object Object]»", () => {
  assert.equal(limpiarTextoVoz({ a: 1 }), ""); assert.equal(limpiarTextoVoz(["hola"]), ""); assert.equal(limpiarTextoVoz(42), "");
});

test("topes: por ráfaga, por usuario y hora, por día (peticiones y caracteres) y por mes; solo se rechaza al SUPERAR el tope", () => {
  const t = topesTts({});
  assert.deepEqual(t, { usuarioHora: 60, rafaga: 3, diario: 800, diarioCaracteres: 150000, mensual: 15000 });
  assert.deepEqual(topesTts({ MILA_TTS_BURST_LIMIT: "5", MILA_TTS_DAILY_CHARS: "x" }), Object.assign({}, t, { rafaga: 5 }));
  const ok = { usuarioHora: 1, rafaga: 1, diario: 1, diarioCaracteres: 100, mensual: 1 };
  assert.equal(evaluarTopesTts(ok, t).permitido, true);
  assert.equal(evaluarTopesTts(Object.assign({}, ok, { rafaga: 4 }), t).motivo, "rafaga");
  assert.equal(evaluarTopesTts(Object.assign({}, ok, { rafaga: 3 }), t).permitido, true, "tres simultáneas sí; la cuarta no");
  assert.equal(evaluarTopesTts(Object.assign({}, ok, { usuarioHora: 61 }), t).motivo, "usuario");
  assert.equal(evaluarTopesTts(Object.assign({}, ok, { diario: 801 }), t).motivo, "diario");
  assert.equal(evaluarTopesTts(Object.assign({}, ok, { diarioCaracteres: 150001 }), t).motivo, "diario");
  assert.equal(evaluarTopesTts(Object.assign({}, ok, { diarioCaracteres: Number.POSITIVE_INFINITY }), t).permitido, false, "si no se pueden contar todas las filas del día, falla cerrado");
  assert.equal(evaluarTopesTts(Object.assign({}, ok, { mensual: 15001 }), t).motivo, "mensual");
  assert.match(evaluarTopesTts(Object.assign({}, ok, { mensual: 15001 }), t).mensaje, /texto/);
});

test("nombres de pacientes: detecta nombre + primer apellido, ignora palabras comunes y no se confunde con acentos", () => {
  assert.deepEqual(nombresPropios("Listo, preparé la cita de María Fernanda Rangel Duarte para el Martes"), ["maria", "fernanda", "rangel", "duarte"]);
  assert.deepEqual(nombresPropios("Hola Doctor, tienes 3 citas el Martes en Sucursal Centro"), ["centro"]);
  const pacientes = [{ nombre: "Maria Fernanda", apellido: "Rangel Duarte" }, { nombre: "Luis", apellido: "Soto" }, { nombre: "Ana", apellido: "" }];
  assert.equal(coincidePaciente(nombresPropios("La cita de María Fernanda Rangel"), pacientes), true);
  assert.equal(coincidePaciente(nombresPropios("Hola Luis Soto"), pacientes), true);
  assert.equal(coincidePaciente(nombresPropios("Hola Luis, buenos días"), pacientes), false, "solo el nombre de pila no basta (se acepta ese riesgo)");
  assert.equal(coincidePaciente(nombresPropios("Hola Dra. Soto, tienes 3 citas"), pacientes), false);
  assert.equal(coincidePaciente([], pacientes), false); assert.equal(coincidePaciente(["luis", "soto"], null), false);
});

test("créditos y códigos de error del proveedor", () => {
  assert.equal(creditosTts(1), 1); assert.equal(creditosTts(500), 1); assert.equal(creditosTts(501), 2); assert.equal(creditosTts(0), 1);
  assert.equal(codigoProveedor(401).code, "tts_not_configured"); assert.equal(codigoProveedor(402).code, "tts_provider_quota"); assert.equal(codigoProveedor(429).code, "tts_provider_quota"); assert.equal(codigoProveedor(500).code, "tts_provider_error");
  assert.ok(esUuid("11111111-1111-4111-8111-111111111111")); assert.equal(esUuid("x"), false);
});

test("las cifras se dicen con palabras en español (fechas, horas, dinero, porcentajes, decimales, teléfonos, género de «uno»)", async () => {
  const { limpiarTextoVoz: l, enteroEnPalabras: e } = await import("../supabase/functions/_shared/mila-tts-core.mjs");
  assert.equal(l("Tienes cita el 12/03/2026 a las 10:30."), "Tienes cita el doce de marzo de dos mil veintiséis a las diez treinta.");
  assert.equal(l("a las 9:00 y 9:05"), "a las nueve en punto y nueve cero cinco");
  assert.equal(l("Cuesta $1,500 pesos o $500.50"), "Cuesta mil quinientos pesos o quinientos pesos con cincuenta centavos");
  assert.equal(l("Son $1 y $2,000,000."), "Son un peso y dos millones de pesos.");
  assert.equal(l("Tomas 3.5 mg, 50% más."), "Tomas tres punto cinco mg, cincuenta por ciento más.");
  assert.equal(l("Tengo 1 año, 1 vez, 21 días, 31 citas."), "Tengo un año, una vez, veintiún días, treinta y una citas.");
  assert.equal(l("Llama al 55 1234 5678."), "Llama al cinco cinco uno dos tres cuatro cinco seis siete ocho.");
  assert.equal(l("De 3-4 veces. Tienes 45 años."), "De tres a cuatro veces. Tienes cuarenta y cinco años.");
  assert.equal(l("B12 y 3D"), "B12 y 3D", "cifras pegadas a letras no se tocan");
  assert.deepEqual([0, 16, 21, 30, 100, 101, 999, 1000, 2026, 1000000, 2500000].map(e), ["cero", "dieciséis", "veintiuno", "treinta", "cien", "ciento uno", "novecientos noventa y nueve", "mil", "dos mil veintiséis", "un millón", "dos millones quinientos mil"]);
  assert.equal(e(1e12), String(1e12), "fuera de rango: dígitos");
});

test("números clínicos: piezas, montos largos, fechas ISO, fracciones, decimal con coma y unidades no cambian de sentido", async () => {
  const { limpiarTextoVoz: l } = await import("../supabase/functions/_shared/mila-tts-core.mjs");
  assert.equal(l("Piezas 11 12 13 14 y citas 10 20 30 40."), "Piezas once doce trece catorce y citas diez veinte treinta cuarenta.", "no son teléfonos");
  assert.equal(l("1500000 pesos y 1000000 de personas."), "un millón quinientos mil pesos y un millón de personas.");
  assert.equal(l("Fecha 2026-03-15, 15/03 y 15/03/26."), "Fecha quince de marzo de dos mil veintiséis, quince de marzo y quince de marzo de dos mil veintiséis.");
  assert.equal(l("Tome 1/2 tableta, 1/4 de pastilla y 3/4."), "Tome media tableta, un cuarto de pastilla y tres cuartos.");
  assert.equal(l("2,5 mg, 1,5 tabletas, 500mg y 10 g."), "dos punto cinco mg, uno punto cinco tabletas, quinientos mg y diez g.");
  assert.equal(l("Al 55 1234 5678, al 5512345678 o +52 55 1234 5678."), "Al cinco cinco uno dos tres cuatro cinco seis siete ocho, al cinco cinco uno dos tres cuatro cinco seis siete ocho o más cinco dos cinco cinco uno dos tres cuatro cinco seis siete ocho.");
  assert.equal(l("Hace -5 grados, de 9:00-10:30."), "Hace menos cinco grados, de nueve en punto a diez treinta.");
  assert.equal(l("3D, B12, 10.5% y 1,500 pesos."), "3D, B12, diez punto cinco por ciento y mil quinientos pesos.");
  const t0 = Date.now(); for (const x of ["1 ", "1-", "1,", "1.", "12/", "$", "9".repeat(2)]) l(x.repeat(4000)); l("9".repeat(8000)); assert.ok(Date.now() - t0 < 2000, "sin backtracking catastrófico");
});

test("dosis con fracción, miles con punto y rangos decimales no se confunden con fechas ni se parten", async () => {
  const { limpiarTextoVoz: l } = await import("../supabase/functions/_shared/mila-tts-core.mjs");
  assert.equal(l("Dosis 2.5/3 mg y 1.5/2 ml."), "Dosis dos punto cinco sobre tres mg y uno punto cinco sobre dos ml.");
  assert.equal(l("Cuesta 1.000 pesos, $12.345 y 12.345 pesos."), "Cuesta mil pesos, doce mil trescientos cuarenta y cinco pesos y doce mil trescientos cuarenta y cinco pesos.");
  assert.equal(l("Hasta 2.5-3 mg, de 3-4 veces, 10-20 mg y 1-2 veces."), "Hasta dos punto cinco a tres mg, de tres a cuatro veces, diez a veinte mg y uno a dos veces.");
  assert.equal(l("Tel 55-1234-5678 y 15-03-2026."), "Tel cinco cinco uno dos tres cuatro cinco seis siete ocho y quince de marzo de dos mil veintiséis.");
});

test("cuerpoElevenLabs: previous_text/next_text solo si vienen; contextoVoz limpia, recorta e ignora lo que no es cadena", () => {
  const a = ajustesVoz({ ELEVENLABS_VOICE_ID: "AbCdEf1234567890xYz" });
  const base = cuerpoElevenLabs("Hola", a, true);
  assert.deepEqual(cuerpoElevenLabs("Hola", a, true, null), base); assert.deepEqual(cuerpoElevenLabs("Hola", a, true, {}), base);
  const c = cuerpoElevenLabs("Hola", a, false, { prev: "Antes.", next: "Después." });
  assert.equal(c.previous_text, "Antes."); assert.equal(c.next_text, "Después."); assert.equal("language_code" in c, false);
  assert.equal("next_text" in cuerpoElevenLabs("Hola", a, true, { prev: "Antes." }), false);
  assert.equal(contextoVoz(42, { a: 1 }), null); assert.equal(contextoVoz("", "  "), null);
  const x = contextoVoz("x".repeat(400) + " fin", "**Sigue** " + "y".repeat(400));
  assert.equal(x.prev.length, 300); assert.ok(x.prev.endsWith("fin")); assert.equal(x.next.length, 300); assert.ok(x.next.startsWith("Sigue"));
});
