// material-suggest: la IA solo sugiere. Permiso en servidor, alcance por sesión, nada de pacientes, topes, medición y cobro solo tras respuesta.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const fn = read("supabase/functions/material-suggest/index.ts");
// El archivo tiene dos partes: modoKit() (modo service_kit) y Deno.serve (modo consulta + despacho). Cada prueba mira la suya.
const corte = fn.indexOf("Deno.serve(");
const kitSrc = fn.slice(fn.indexOf("async function modoKit"), corte);
const consultaSrc = fn.slice(corte);
const antesEn = (src, a, b) => assert.ok(src.indexOf(a) >= 0 && src.indexOf(b) >= 0 && src.indexOf(a) < src.indexOf(b), `${a} antes de ${b}`);
const antes = (a, b) => antesEn(consultaSrc, a, b);

test("exige sesión y permiso de lectura de inventario (read o manage) decidido en el servidor, antes de la IA", () => {
  assert.match(fn, /requireUser\(req, CORS\)/);
  assert.match(fn, /\["inventory\.read", "inventory\.manage"\]\.map\(\(permiso\) => asUser\.rpc\("smyl_has_permission"/);
  assert.match(fn, /permisos\.some\(\(p\) => p\.data === true\)\) return json\(CORS, 403, \{ ok: false, code: "forbidden"/);
  antes("asUser.rpc(\"smyl_has_permission\"", "api.anthropic.com"); antes("asUser.rpc(\"smyl_has_permission\"", "asUser.rpc(\"smyl_inventory_snapshot\"");
});

test("valida uuid de servicio y ubicación (400 bad_request), servicio activo del tenant y ubicación visible para la sesión", () => {
  assert.match(fn, /esUuid\(body\.service_id\) \|\| !esUuid\(body\.location_id\)[\s\S]{0,120}code: "bad_request"/);
  assert.match(fn, /from\("smyl_services"\)[^;]*\.eq\("tenant_id", tenantId\)\.eq\("id", serviceId\)\.eq\("active", true\)/);
  assert.match(fn, /asUser\.rpc\("smyl_inventory_location_visible", \{ t: tenantId, p_location_id: locationId \}\)/);
  assert.match(fn, /asUser\.rpc\("smyl_inventory_snapshot", \{ p_location_id: locationId \}\)/);
});

test("sin insumos con existencia: 200 no_inventory ANTES de topes, créditos y de llamar a la IA", () => {
  assert.match(fn, /code: "no_inventory", error: "No hay insumos con existencia en esta ubicación\."/);
  antes("code: \"no_inventory\"", "evaluarTopeMaterial("); antes("code: \"no_inventory\"", "api.anthropic.com");
});

test("no lee tablas de pacientes, citas, notas ni profesionales, ni costos; a la IA solo va el texto armado por el núcleo", () => {
  assert.doesNotMatch(fn, /camila_pacientes|smyl_appointments|smyl_clinical|smyl_notes|smyl_professionals|patient_id|appointment|unit_cost|reference_cost/);
  const froms = [...fn.matchAll(/\.from\("([a-z_]+)"\)/g)].map((m) => m[1]).sort();
  assert.deepEqual([...new Set(froms)], ["smyl_ai_usage_log", "smyl_inventory_items", "smyl_services", "smyl_wallets"]);
  // El catálogo (único acceso a smyl_inventory_items) solo se lee en el modo kit y con la sesión de la persona.
  assert.equal(consultaSrc.includes("smyl_inventory_items"), false);
  assert.match(fn, /construirTextoMaterial\(servicio, items\)/);
});

test("topes diario y mensual con el feature material_suggest (429 quota) y créditos (402 credits) antes de la IA", () => {
  assert.match(fn, /\.eq\("feature", MATERIAL_SUGGEST_FEATURE\)/); assert.match(fn, /feature: MATERIAL_SUGGEST_FEATURE/);
  assert.match(fn, /evaluarTopeMaterial\(dia\.count \|\| 0, mes\.count \|\| 0, topesMaterialDeEntorno\(Deno\.env\)\)/);
  assert.match(fn, /return json\(CORS, 429, \{ ok: false, code: "quota"/); assert.match(fn, /json\(CORS, 402, \{ ok: false, code: "credits"/);
  assert.match(fn, /CONSUMABLES_ENFORCED = \(Deno\.env\.get\("SMYL_CONSUMABLES_ENFORCED"\) \|\| "false"\) === "true"/);
  antes("evaluarTopeMaterial(", "api.anthropic.com"); antes("code: \"credits\"", "api.anthropic.com");
});

test("salida estructurada con esfuerzo bajo; se mide siempre; cobra 1 crédito solo si la IA respondió; 502 ai_error sin cobrar", () => {
  assert.match(fn, /output_config: \{ effort: "low", format: \{ type: "json_schema", schema: MATERIAL_SCHEMA \} \}/);
  assert.match(fn, /model: FISCAL_EXTRACT_MODEL/);
  antes("await medir(tenantId", "smyl_consume");
  antes("code: \"ai_error\"", "smyl_consume");
  assert.match(fn, /if \(!sugerencia\) return json\(CORS, 502, \{ ok: false, code: "ai_error"/);
  assert.match(fn, /p_resource: "ai_credits", p_quantity_units: 1/); assert.match(fn, /p_enforce: CONSUMABLES_ENFORCED/);
  assert.equal((consultaSrc.match(/smyl_consume/g) || []).length, 1);
  assert.match(fn, /return json\(CORS, 200, \{ ok: true, items: sugerencia \}\)/);
});

test("no escribe inventario ni registra datos de la clínica en logs", () => {
  assert.doesNotMatch(fn, /smyl_post_inventory_movement|smyl_inventory_movements|\.(update|upsert|delete)\(/);
  assert.doesNotMatch(fn, /console\.(log|info)\(/);
  for (const e of fn.match(/console\.error\([^)]*\)/g) || []) assert.doesNotMatch(e, /items|texto|servicio|snap|body\b|inventar/i, e);
});

test("modo service_kit: valida body.mode antes que todo; sin modo o «consulta» sigue el flujo de siempre", () => {
  assert.match(consultaSrc, /modo !== undefined && modo !== "consulta" && modo !== "service_kit"\) return json\(CORS, 400, \{ ok: false, code: "bad_request"/);
  assert.match(consultaSrc, /if \(modo === "service_kit"\) return await modoKit\(req, CORS, tenantId, body\)/);
  antesEn(consultaSrc, "modo !== undefined", "esUuid(body.service_id)"); antesEn(consultaSrc, "modo !== undefined", "smyl_has_permission");
  // El modo consulta conserva su permiso (read o manage), su inventario por sesión y su respuesta.
  assert.match(consultaSrc, /\["inventory\.read", "inventory\.manage"\]\.map/);
  assert.match(consultaSrc, /asUser\.rpc\("smyl_inventory_snapshot", \{ p_location_id: locationId \}\)/);
  assert.match(consultaSrc, /return json\(CORS, 200, \{ ok: true, items: sugerencia \}\)/);
  assert.match(consultaSrc, /system: MATERIAL_SYSTEM/); assert.match(consultaSrc, /request_id|medir\(tenantId, \{ ok: !!sugerencia/);
  assert.doesNotMatch(consultaSrc, /KIT_|leerKit|prepararCatalogo/);
});

test("modo service_kit: exige inventory.manage (no basta inventory.read), validado en el servidor con la sesión", () => {
  assert.ok(kitSrc.length > 500);
  assert.match(kitSrc, /asUser\.rpc\("smyl_has_permission", \{ p_tenant_id: tenantId, p_permission: "inventory\.manage" \}\)/);
  assert.doesNotMatch(kitSrc.replace(/\/\/.*$/gm, ""), /inventory\.read/);
  assert.match(kitSrc, /permiso\.data !== true\) return json\(CORS, 403, \{ ok: false, code: "forbidden"/);
  assert.match(kitSrc, /permiso\.error\) return json\(CORS, 503, \{ ok: false, code: "unavailable"/);
  assert.match(kitSrc, /esUuid\(body\.service_id\)\) return json\(CORS, 400, \{ ok: false, code: "bad_request"/);
});

test("modo service_kit: servicio activo del tenant y catálogo leído con asUser (no con admin), sin existencias, costos ni pacientes", () => {
  assert.match(kitSrc, /admin\.from\("smyl_services"\)[^;]*\.eq\("tenant_id", tenantId\)\.eq\("id", serviceId\)\.eq\("active", true\)/);
  assert.match(kitSrc, /asUser\.from\("smyl_inventory_items"\)\.select\("id,name,unit,category"\)\.eq\("tenant_id", tenantId\)\.eq\("active", true\)\.order\("name"/);
  assert.doesNotMatch(kitSrc, /admin\.from\("smyl_inventory_items"\)/);
  assert.doesNotMatch(kitSrc, /snapshot|no_inventory|on_hand|unit_cost|reference_cost|patient_id|appointment|camila_pacientes/);
  assert.match(kitSrc, /prepararCatalogo\(cat\.data\)/); assert.match(kitSrc, /construirTextoKit\(servicio, catalogo\)/);
  assert.match(kitSrc, /system: KIT_SYSTEM/); assert.match(kitSrc, /schema: KIT_SCHEMA/);
});

test("modo service_kit: orden permiso → servicio → catálogo → topes → IA → cobro; mismo feature; request_id kit: y metadata.mode", () => {
  const orden = ['"inventory.manage"', 'from("smyl_services")', 'from("smyl_inventory_items")', "evaluarTopeMaterial(", 'code: "credits"', "api.anthropic.com", "await medir(tenantId", 'code: "ai_error"', "smyl_consume"];
  for (let i = 0; i < orden.length - 1; i++) antesEn(kitSrc, orden[i], orden[i + 1]);
  assert.match(kitSrc, /\.eq\("feature", MATERIAL_SUGGEST_FEATURE\)/); assert.match(kitSrc, /return json\(CORS, 429, \{ ok: false, code: "quota"/);
  assert.match(kitSrc, /}, "kit"\);/); assert.match(fn, /request_id: r\.id \? `\$\{prefijo\}:\$\{r\.id\}`/); assert.match(fn, /prefijo = "mat"/);
  assert.match(kitSrc, /p_source_type: MATERIAL_SUGGEST_FEATURE/); assert.match(kitSrc, /p_metadata: \{ mode: "service_kit"/);
  assert.match(kitSrc, /p_resource: "ai_credits", p_quantity_units: 1/); assert.match(kitSrc, /p_enforce: CONSUMABLES_ENFORCED/);
  assert.match(kitSrc, /if \(!kit\) return json\(CORS, 502, \{ ok: false, code: "ai_error"/);
  assert.match(kitSrc, /return json\(CORS, 200, \{ ok: true, items: kit\.items, missing: kit\.missing \}\)/);
  assert.equal((kitSrc.match(/smyl_consume/g) || []).length, 1);
  assert.doesNotMatch(kitSrc, /no_inventory/);
  assert.doesNotMatch(kitSrc, /\.(update|upsert|delete|insert)\(/);
});

test("registro: verify_jwt=false (preflight CORS), migración con todos los valores anteriores y sentinel", () => {
  assert.match(read("supabase/config.toml"), /\[functions\.material-suggest\]\s*\nverify_jwt = false/);
  const mig = read("supabase/migrations/20270129110000_smyl_ai_usage_material_suggest.sql");
  assert.match(mig, /begin;[\s\S]*commit;/); assert.match(mig, /drop constraint if exists smyl_ai_usage_log_feature_check/);
  for (const f of ["radiograph_analysis", "radiograph_toothmap", "clinical_photo_analysis", "mila_history_interview", "mila_exam_dictation", "cloud_classify", "fiscal_extract", "compliance_assistant", "patient_import", "mila_tts", "material_suggest"]) assert.ok(mig.includes(`'${f}'`), f);
  assert.match(read("supabase/functions/_shared/migration-sentinels.mjs"), /'20270129110000': \{ sentinel: .*material_suggest/);
});

test("el archivo único para pegar en el panel no declara dos veces el mismo nombre", () => {
  const bundle = read("docs/bundles/material-suggest.single-file.ts");
  assert.match(bundle, /MATERIAL_SYSTEM/);
  const vistos = new Set();
  for (const m of bundle.matchAll(/^const \{([^}]*)\} = \(\(\) => \{/gm)) for (const n of m[1].split(",").map((x) => x.trim()).filter(Boolean)) { assert.ok(!vistos.has(n), n); vistos.add(n); }
});
