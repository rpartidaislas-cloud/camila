// patient-import-extract: la IA solo sugiere. Permisos en servidor, confirmación de la clínica, topes, medición y nada de contenido en logs.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const fn = read("supabase/functions/patient-import-extract/index.ts");

test("exige sesión, patients.manage Y clinical.write decididos en el servidor, y la confirmación de la clínica", () => {
  assert.match(fn, /requireUser\(req, CORS\)/);
  assert.match(fn, /\["patients\.manage", "clinical\.write"\]\.map\(\(permiso\) => asUser\.rpc\("smyl_has_permission"/);
  assert.match(fn, /alta\.data !== true \|\| clinico\.data !== true\) return json\(CORS, 403/);
  assert.match(fn, /body\.clinic_attestation !== true\) return json\(CORS, 400/);
  const orden = (a, b) => assert.ok(fn.indexOf(a) < fn.indexOf(b), `${a} antes de ${b}`);
  orden("clinic_attestation", "smyl_has_permission"); orden("smyl_has_permission", "api.anthropic.com");
});

test("solo SUGIERE: no inserta ni actualiza pacientes ni guarda los archivos", () => {
  assert.doesNotMatch(fn, /from\("camila_pacientes"\)\s*\.\s*(insert|update|upsert|delete)/);
  assert.doesNotMatch(fn, /storage\.from|\.upload\(|smyl_register_patient_file|smyl_save_/);
  assert.match(fn, /Solo SUGIERE|solo SUGIERE|SUGIERE/);
});

test("valida los archivos antes de gastar IA y aplica topes diario y mensual por clínica con el feature patient_import", () => {
  assert.match(fn, /validarArchivos\(archivos\)/);
  assert.match(fn, /\.eq\("feature", "patient_import"\)/); assert.match(fn, /evaluarTopeImportacion\(dia\.count \|\| 0, mes\.count \|\| 0, topesDeEntorno\(Deno\.env\)\)/);
  assert.match(fn, /return json\(CORS, 429/); assert.ok(fn.indexOf("evaluarTopeImportacion(") < fn.indexOf("api.anthropic.com"));
});

test("llama a la API con salida estructurada y mide el consumo; nunca registra las hojas ni datos del paciente", () => {
  assert.match(fn, /output_config: \{ effort: IMPORT_EFFORT, format: \{ type: "json_schema", schema: IMPORT_SCHEMA \} \}/);
  assert.match(fn, /feature: "patient_import"/); assert.match(fn, /p_source_type: "patient_import"/); assert.match(fn, /smyl_consume/);
  assert.doesNotMatch(fn, /console\.(log|info)\(/);
  const errores = fn.match(/console\.error\([^)]*\)/g) || [];
  for (const e of errores) assert.doesNotMatch(e, /file_base64|extraccion|texto|body\b/, e);
});

test("los duplicados se buscan con la sesión de la persona (respeta su alcance) y con valores saneados", () => {
  assert.match(fn, /buscarExistentes\(asUser, tenantId, extraccion\.paciente\)/);
  assert.match(fn, /asUser\.from\("camila_pacientes"\)\.select\(columnas\)\.eq\("tenant_id", tenantId\)/);
  assert.match(fn, /replace\(\/\[\^\\p\{L\}\\p\{N\}@\._\+\\- \]\/gu, ""\)/);
});

test("registro: verify_jwt, migración del feature, sentinel y etiqueta de consumo", () => {
  assert.match(read("supabase/config.toml"), /\[functions\.patient-import-extract\]\s*\nverify_jwt = false/);
  const mig = read("supabase/migrations/20261220100000_smyl_patient_import_usage.sql");
  assert.match(mig, /begin;[\s\S]*commit;/); assert.match(mig, /drop constraint if exists smyl_ai_usage_log_feature_check/);
  for (const f of ["radiograph_analysis", "radiograph_toothmap", "clinical_photo_analysis", "mila_history_interview", "mila_exam_dictation", "cloud_classify", "fiscal_extract", "compliance_assistant", "patient_import"]) assert.ok(mig.includes(`'${f}'`), f);
  assert.match(read("scripts/migration-sentinels.mjs"), /'20261220100000': \{ sentinel: .*patient_import/);
  assert.match(read("smyl-consumption.js"), /patient_import:'Pacientes · Importar expediente físico'/);
});

test("la pantalla está cargada en app.html y sw.js con paridad en mobile/www y sin cambiar versiones a medias", () => {
  for (const base of ["", "mobile/www/"]) {
    const app = read(`${base}app.html`), sw = read(`${base}sw.js`);
    assert.match(app, /smyl-patient-import\.css\?v=2/); assert.match(app, /smyl-patient-import\.js\?v=3/); assert.match(app, /Importar desde papel/);
    assert.match(sw, /\/camila\/smyl-patient-import\.js\?v=3/); assert.match(sw, /\/camila\/smyl-patient-import\.css\?v=2/); assert.match(sw, /importar-propuestas-v1(?:-exploracion-bucal-v1)?(?:-seguridad-o0-v1)?(?:-exploracion-complementaria-v1)?(?:-denticion-temporal-v1)?';/);
  }
  for (const f of ["smyl-patient-import.js", "smyl-patient-import.css", "smyl-consumption.js", "consumos.html", "app.html", "sw.js"]) assert.equal(read(f), read(`mobile/www/${f}`), `${f} idéntico en mobile/www`);
});

test("la pantalla usa textContent para lo que viene de la IA o del servidor y nunca innerHTML", () => {
  const ui = read("smyl-patient-import.js");
  assert.doesNotMatch(ui, /innerHTML|insertAdjacentHTML|document\.write/);
  assert.match(ui, /'patient-import-extract'/); assert.match(ui, /clinic_attestation: true/);
  assert.match(ui, /p_category: 'other'/); assert.match(ui, /SmylSecureFiles\.verify/);
  assert.doesNotMatch(ui, /localStorage|sessionStorage/, "no se guardan datos del paciente en el navegador");

  // Propuestas de historia: siempre origen «ai», sin nota fuente, y nunca se decide desde el importador.
  assert.match(ui, /smyl_propose_history_change/); assert.match(ui, /p_origin: 'ai'/); assert.match(ui, /p_source_note_id: null/);
  assert.doesNotMatch(ui, /smyl_decide_history_proposal|smyl_save_patient_history|smyl_save_clinical_background|smyl_patient_histories/, "el importador no escribe ni confirma el historial");
});

test("el archivo único para pegar en el panel no declara dos veces el mismo nombre (si no, la función no arranca: BOOT_ERROR)", () => {
  const bundle = read("docs/bundles/patient-import-extract.single-file.ts");
  const vistos = new Map();
  for (const m of bundle.matchAll(/^const \{([^}]*)\} = \(\(\) => \{/gm)) {
    for (const n of m[1].split(",").map((x) => x.trim()).filter(Boolean)) {
      assert.ok(!vistos.has(n), `«${n}» se declara en dos bloques del archivo único`);
      vistos.set(n, true);
    }
  }
  assert.ok(vistos.has("evaluarTopeImportacion") && vistos.has("evaluarTope"));
});
