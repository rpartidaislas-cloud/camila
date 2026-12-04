// Voz de MILA (ElevenLabs): reglas puras de limpieza de texto, ajustes, topes y errores del proveedor.
import test from "node:test";
import assert from "node:assert/strict";
import { TTS_MAX_CHARS, limpiarTextoVoz, ajustesVoz, urlElevenLabs, cuerpoElevenLabs, topesTts, evaluarTopesTts, creditosTts, codigoProveedor, esUuid, nombresPropios, coincidePaciente } from "../supabase/functions/_shared/mila-tts-core.mjs";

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
