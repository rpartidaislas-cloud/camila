// Importar expedientes físicos: lee con IA las hojas escaneadas de UN expediente y SUGIERE los datos para dar de alta al paciente.
// No escribe nada en la base ni guarda los archivos: la persona revisa y confirma en pantalla (el alta y los originales se guardan desde el cliente con sus permisos).
// Requiere patients.manage Y clinical.write (alta de paciente + archivo clínico) y que la persona confirme que la clínica puede digitalizar el expediente.
import { createClient } from "npm:@supabase/supabase-js@2";
import { requireUser } from "../_shared/auth.ts";
import { makeCors } from "../_shared/cors.ts";
import { inicioDiaUTC, inicioMesUTC } from "../_shared/ai-quota.ts";
import {
  IMPORT_MODEL_DEFAULT, IMPORT_MAX_TOKENS, IMPORT_EFFORT, IMPORT_TIMEOUT_MS, IMPORT_SCHEMA, IMPORT_SYSTEM, IMPORT_MAX_TOTAL_BASE64,
  topesDeEntorno, evaluarTopeImportacion, validarArchivos, normalizarImportacion, candidatosDuplicado, costoEstimadoUsd, creditosPorLectura,
} from "../_shared/patient-import-core.mjs";

const SB_URL = Deno.env.get("SUPABASE_URL") || Deno.env.get("SB_URL") || "";
const SB_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") || Deno.env.get("SB_ANON_KEY") || "";
const SB_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || Deno.env.get("SB_SERVICE_ROLE_KEY") || "";
const admin = createClient(SB_URL, SB_SERVICE_ROLE_KEY);
const MODEL = Deno.env.get("PATIENT_IMPORT_MODEL") || IMPORT_MODEL_DEFAULT;
const MAX_BODY = IMPORT_MAX_TOTAL_BASE64 + 600_000;
// Igual que el resto de SMYL: mientras no se active el cobro de consumibles, el consumo se mide (meter_only) sin bloquear.
const CONSUMABLES_ENFORCED = (Deno.env.get("SMYL_CONSUMABLES_ENFORCED") || "false") === "true";

// deno-lint-ignore no-explicit-any
type Json = Record<string, any>;
const json = (cors: Record<string, string>, status: number, body: Json) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" } });

async function medir(tenant: string, requestId: string | null, outcome: "ok" | "incomplete" | "error", usage: Json | null, ms: number, stop: unknown) {
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.round(v) : null);
  const { error } = await admin.from("smyl_ai_usage_log").insert({
    tenant_id: tenant, feature: "patient_import", model: MODEL, request_id: requestId ? requestId.slice(0, 120) : null, outcome,
    input_tokens: n(usage?.input_tokens), output_tokens: n(usage?.output_tokens), cache_read_tokens: n(usage?.cache_read_input_tokens),
    cache_write_tokens: n(usage?.cache_creation_input_tokens), duration_ms: n(ms), stop_reason: typeof stop === "string" ? stop.slice(0, 40) : null,
    estimated_cost_usd: costoEstimadoUsd(MODEL, usage),
  });
  if (error) console.error("[patient-import-extract] no se pudo medir:", error.message);
}

// Posibles duplicados con la sesión de la persona (así se respeta su alcance por sucursal): por fecha de nacimiento, correo y primer nombre.
// Los valores van saneados porque forman parte de un filtro PostgREST; el teléfono y el correo se revisan además al guardar.
async function buscarExistentes(asUser: ReturnType<typeof createClient>, tenantId: string, p: Json): Promise<Json[]> {
  const limpio = (s: string) => String(s || "").replace(/[^\p{L}\p{N}@._+\- ]/gu, "").trim();
  const filas = new Map<string, Json>();
  const columnas = "id,nombre,apellido,telefono,email,fecha_nacimiento";
  const consultas: Promise<{ data: Json[] | null }>[] = [];
  const base = () => asUser.from("camila_pacientes").select(columnas).eq("tenant_id", tenantId).limit(25);
  if (p.fecha_nacimiento) consultas.push(base().eq("fecha_nacimiento", p.fecha_nacimiento) as never);
  if (p.email) consultas.push(base().eq("email", limpio(p.email).toLowerCase()) as never);
  const primer = limpio(String(p.nombre || "").split(" ")[0]);
  if (primer.length >= 3) consultas.push(base().ilike("nombre", `${primer}%`) as never);
  for (const r of await Promise.all(consultas)) for (const f of r.data || []) filas.set(String(f.id), f);
  return Array.from(filas.values());
}

Deno.serve(async (req: Request) => {
  const CORS = makeCors(req);
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json(CORS, 405, { error: "Método no permitido." });
  const { user, tenantId, response: authError } = await requireUser(req, CORS);
  if (authError) return authError;
  if (!user || !tenantId) return json(CORS, 401, { error: "Sesión requerida." });
  const raw = await req.text();
  if (raw.length > MAX_BODY) return json(CORS, 413, { error: "Las hojas pesan demasiado. Sube menos hojas o con menor tamaño." });
  let body: Json;
  try { body = JSON.parse(raw); } catch { return json(CORS, 400, { error: "Solicitud inválida." }); }
  const archivos = Array.isArray(body.files) ? body.files : [];
  const valido = validarArchivos(archivos);
  if (!valido.ok) return json(CORS, 400, { error: valido.error });
  // Los expedientes son datos de salud de personas que aún no están dadas de alta: la clínica debe confirmar que puede digitalizarlos.
  if (body.clinic_attestation !== true) return json(CORS, 400, { error: "Confirma que la clínica puede digitalizar este expediente y procesarlo con IA." });

  // Permiso: lo decide la sesión de la persona, no el navegador. Dar de alta (patients.manage) y guardar el original (clinical.write).
  const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
  const asUser = createClient(SB_URL, SB_ANON_KEY, { global: { headers: { Authorization: `Bearer ${jwt}` } } });
  const [alta, clinico] = await Promise.all(["patients.manage", "clinical.write"].map((permiso) => asUser.rpc("smyl_has_permission", { p_tenant_id: tenantId, p_permission: permiso })));
  if (alta.data !== true || clinico.data !== true) return json(CORS, 403, { error: "Tu rol no permite dar de alta pacientes e importar expedientes." });

  const ahora = new Date();
  const [dia, mes] = await Promise.all(
    [inicioDiaUTC(ahora), inicioMesUTC(ahora)].map((desde) =>
      admin.from("smyl_ai_usage_log").select("id", { count: "exact", head: true }).eq("tenant_id", tenantId).eq("feature", "patient_import").gte("created_at", desde)),
  );
  const tope = evaluarTopeImportacion(dia.count || 0, mes.count || 0, topesDeEntorno(Deno.env));
  if (!tope.permitido) return json(CORS, 429, { error: tope.mensaje });

  const creditos = creditosPorLectura(archivos.length);
  if (CONSUMABLES_ENFORCED) {
    const { data: wallet } = await admin.from("smyl_wallets").select("balance_units").eq("tenant_id", tenantId).eq("resource", "ai_credits").maybeSingle();
    if (!wallet || Number(wallet.balance_units) < creditos) return json(CORS, 402, { error: "No hay créditos de IA suficientes para leer el expediente. Captura los datos a mano." });
  }

  const key = Deno.env.get("ANTHROPIC_API_KEY");
  if (!key) return json(CORS, 503, { error: "La IA no está configurada todavía. Captura los datos a mano." });

  const inicio = Date.now();
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), IMPORT_TIMEOUT_MS);
    // deno-lint-ignore no-explicit-any
    const hojas = archivos.map((f: any) => ({ type: f.media_type === "application/pdf" ? "document" : "image", source: { type: "base64", media_type: f.media_type, data: f.file_base64 } }));
    const resp = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST", signal: controller.signal,
      headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({
        model: MODEL, max_tokens: IMPORT_MAX_TOKENS, system: IMPORT_SYSTEM,
        messages: [{ role: "user", content: [...hojas, { type: "text", text: "Copia los datos de este expediente de paciente." }] }],
        output_config: { effort: IMPORT_EFFORT, format: { type: "json_schema", schema: IMPORT_SCHEMA } },
      }),
    }).finally(() => clearTimeout(timer));
    const message = await resp.json().catch(() => ({}));
    const duracion = Date.now() - inicio;
    if (!resp.ok) {
      // Solo tipo y mensaje del error de la API (nunca las hojas): permite diagnosticar sin exponer datos del paciente.
      console.error("[patient-import-extract] la API rechazó la solicitud:", resp.status, message?.error?.type || "", String(message?.error?.message || "").slice(0, 300));
      await medir(tenantId, message?.request_id || null, "error", null, duracion, `api_${resp.status}`);
      return json(CORS, 502, { error: "La IA no pudo leer el expediente. Captura los datos a mano." });
    }
    const texto = Array.isArray(message.content) ? message.content.filter((b: Json) => b?.type === "text").map((b: Json) => b.text).join("") : "";
    const extraccion = normalizarImportacion(texto);
    await medir(tenantId, message.id || null, extraccion ? "ok" : "incomplete", message.usage || null, duracion, message.stop_reason);
    const { error: usageError } = await admin.rpc("smyl_consume", {
      p_tenant_id: tenantId, p_resource: "ai_credits", p_quantity_units: creditos,
      p_idempotency_key: `patient-import:${message.id || crypto.randomUUID()}`,
      p_source_type: "patient_import", p_source_id: null, p_provider: "anthropic", p_provider_model: MODEL,
      p_metadata: { token_usage: message.usage || null, estimated_cost_usd: costoEstimadoUsd(MODEL, message.usage), outcome: extraccion ? "ok" : "incomplete", hojas: archivos.length },
      p_enforce: CONSUMABLES_ENFORCED,
    });
    if (usageError) console.error("[patient-import-extract] no se pudo registrar el consumo:", usageError.message);
    if (!extraccion) return json(CORS, 502, { error: "La IA no dio una respuesta clara. Captura los datos a mano." });
    if (!extraccion.es_expediente) return json(CORS, 422, { error: "Las hojas no parecen un expediente de paciente. Revisa los archivos que subiste." });
    const duplicados = candidatosDuplicado(extraccion.paciente, await buscarExistentes(asUser, tenantId, extraccion.paciente).catch(() => []));
    return json(CORS, 200, { ok: true, extraccion, duplicados, hojas: archivos.length });
  } catch (e) {
    await medir(tenantId, null, "error", null, Date.now() - inicio, null);
    return json(CORS, 502, { error: (e as Error)?.name === "AbortError" ? "La IA tardó demasiado. Intenta con menos hojas." : "No se pudo contactar a la IA." });
  }
});
