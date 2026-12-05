// mila-tts: sesión obligatoria, clave solo en el servidor, privacidad por paciente, topes y medición sin guardar el texto.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const fn = read("supabase/functions/mila-tts/index.ts") + "\n" + read("supabase/functions/_shared/mila-tts-run.ts"); // la función + su núcleo compartido

test("exige sesión, usa la clave solo del entorno del servidor y responde 503 con código si no está configurada", () => {
  assert.match(fn, /requireUser\(req, CORS\)/); assert.match(fn, /Deno\.env\.get\("ELEVENLABS_API_KEY"\)/);
  assert.match(fn, /if \(!key \|\| !ajustes\.voiceId\) return json\(CORS, 503, \{[^}]*code: "tts_not_configured"/);
  assert.doesNotMatch(fn, /xi-api-key["']?\s*:\s*["'][A-Za-z0-9]/, "ninguna clave escrita en el código");
  const ui = read("smyl-mila-voice.js"); assert.doesNotMatch(ui, /xi-api-key|ELEVENLABS_API_KEY|api\.elevenlabs\.io/, "el navegador no habla con ElevenLabs ni conoce la clave");
});

test("si lo dicho se refiere a un paciente, se exige su autorización de IA antes de mandar el texto fuera", () => {
  assert.match(fn, /esUuid\(body\.paciente_id\)/); assert.match(fn, /respuestaIAnegada\(await permisoIA\(admin, tenantId, body\.paciente_id\)\)/);
  assert.ok(fn.indexOf("permisoIA(") < fn.indexOf("api.elevenlabs") || !fn.includes("api.elevenlabs"), "primero la autorización");
  assert.ok(fn.indexOf("respuestaIAnegada(") < fn.indexOf("pedir(true)"));
});

test("el uso se anota ANTES de llamar al proveedor y se topa por ráfaga, usuario, día (peticiones y caracteres) y mes; sin migración falla cerrado", () => {
  assert.match(fn, /typeof body\.text !== "string"\) return json\(CORS, 400/);
  const orden = (a, b) => assert.ok(fn.indexOf(a) < fn.indexOf(b), `${a} antes de ${b}`);
  orden('outcome: "incomplete"', "evaluarTopesTts("); orden("evaluarTopesTts(", "pedir(true)");
  assert.match(fn, /claveUso: `u:\$\{user\.id\}`/); assert.match(fn, /request_id: claveUso\.slice\(0, 120\)/); assert.match(fn, /input_tokens: texto\.length/); assert.match(fn, /\.eq\("outcome", "incomplete"\)\.gte\("created_at", hace1min\)/);
  assert.match(fn, /filasDia\.length >= 1000 \? Number\.POSITIVE_INFINITY/);
  assert.match(fn, /if \(!tope\.permitido\) \{ await cerrar\("error", "limit"\); return json\(CORS, 429/);
  assert.match(fn, /if \(anotarError \|\| !fila\)[\s\S]{0,460}tts_not_configured/);
  assert.match(fn, /\[usuarioHora, rafaga, dia, diaFilas, mes\]\.some\(\(r\) => r\.error\)[\s\S]{0,260}return json\(CORS, 503/, "si no se puede contar, falla cerrado");
  assert.match(fn, /p_source_type: "mila_tts"/); assert.match(fn, /p_provider: "elevenlabs"/);
  assert.doesNotMatch(fn, /console\.(log|info)\(/);
  for (const e of fn.match(/console\.error\([^)]*\)/g) || []) assert.doesNotMatch(e, /texto|body|raw/, e);
  assert.doesNotMatch(fn, /insert\(\{[^}]*\btext\b|insert\(\{[^}]*\btexto\b\s*[,:}]/, "el texto nunca se guarda");
});

test("sin paciente_id pero nombrando a un paciente de la clínica, se rechaza (el cliente usa la voz del navegador)", () => {
  assert.match(fn, /nombresPropios\(texto\)/); assert.match(fn, /coincidePaciente\(nombres, filas \|\| \[\]\)\) return json\(CORS, 403[^;]*tts_patient_consent/);
  assert.match(fn, /admin\.from\("camila_pacientes"\)\.select\("nombre,apellido"\)\.eq\("tenant_id", tenantId\)/);
  assert.ok(fn.indexOf("coincidePaciente(") < fn.indexOf("pedir(true)"));
});

test("responde audio como octet-stream (supabase-js lo entrega como Blob) y reintenta sin language_code si el modelo lo rechaza", () => {
  assert.match(fn, /"Content-Type": "application\/octet-stream"/);
  assert.match(fn, /resp\.status === 400 \|\| resp\.status === 422\) resp = await pedir\(false\)/);
});

test("registro: verify_jwt=false (preflight CORS), migración del feature, sentinel y etiqueta de consumo", () => {
  assert.match(read("supabase/config.toml"), /\[functions\.mila-tts\]\s*\nverify_jwt = false/);
  const mig = read("supabase/migrations/20261222100000_smyl_mila_tts_usage.sql");
  assert.match(mig, /begin;[\s\S]*commit;/);
  for (const f of ["radiograph_analysis", "radiograph_toothmap", "clinical_photo_analysis", "mila_history_interview", "mila_exam_dictation", "cloud_classify", "fiscal_extract", "compliance_assistant", "patient_import", "mila_tts"]) assert.ok(mig.includes(`'${f}'`), f);
  assert.match(read("supabase/functions/_shared/migration-sentinels.mjs"), /'20261222100000': \{ sentinel: .*mila_tts/); assert.match(read("smyl-consumption.js"), /mila_tts:'MILA · Voz'/);
});

test("el orbe usa el módulo de voz con respaldo, corta al escuchar y apagar la voz, y hay paridad con mobile/www", () => {
  const dock = read("smyl-mila-dock.js");
  assert.match(dock, /window\.SmylMilaVoice\.speak\(String\(text\)\.slice\(0, 400\), \{ patientId: speechPatientId\(\)/);
  assert.equal((dock.match(/SmylMilaVoice\.cancel\(\)/g) || []).length >= 3, true);
  for (const base of ["", "mobile/www/"]) {
    assert.match(read(`${base}app.html`), /smyl-mila-voice\.js\?v=2[\s\S]*smyl-mila-dock\.js\?v=9/);
    assert.match(read(`${base}sw.js`), /\/camila\/smyl-mila-voice\.js\?v=2/); assert.match(read(`${base}sw.js`), /-mila-voz-v2/);
  }
  for (const f of ["smyl-mila-voice.js", "smyl-mila-dock.js", "app.html", "sw.js", "smyl-consumption.js", "consumos.html"]) assert.equal(read(f), read(`mobile/www/${f}`), `${f} idéntico en mobile/www`);
});

test("las respuestas 503/502 traen un `detalle` corto (sin texto ni claves) para diagnosticar sin abrir los registros", () => {
  for (const d of ['detalle: !key ? "falta_clave" : "falta_voz"', 'detalle: `anotacion_${String(anotarError?.code || "sin_fila").slice(0, 12)}`', 'detalle: "conteo_de_topes"', 'detalle: `proveedor_${resp.status}`']) assert.ok(fn.includes(d), d);
  assert.doesNotMatch(fn, /detalle:\s*(texto|body|raw|key)\b(?!\s*\?)/, "el detalle nunca es el texto ni una clave");
  const ui = read("smyl-mila-voice.js"); assert.match(ui, /\[MILA voz\] se usa la voz del navegador:', e2\.code, e2\.detalle/);
});
