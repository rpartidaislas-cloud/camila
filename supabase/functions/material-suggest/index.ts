// Sugerencia de material con IA: cuando un servicio no tiene kit ni historial, propone qué insumos del inventario (de UNA ubicación) suelen usarse.
// SOLO sugiere: no escribe en la base, no descuenta inventario; el doctor revisa y confirma en pantalla.
// Permiso: quien puede LEER el inventario (inventory.read o inventory.manage; el dueño también), decidido aquí con la sesión de la persona.
// A la IA solo viaja el nombre (y categoría / tipo de consulta) del servicio y la lista de insumos (nombre y unidad): nada del paciente, la cita, la nota, el profesional ni costos.
// El inventario se lee con la sesión de la persona (smyl_inventory_snapshot) para que el alcance por sucursal lo imponga la base de datos.
// Segundo modo, body.mode = «service_kit» (Servicios): propone el kit de un servicio a partir del CATÁLOGO de inventario (sin existencias) y avisa qué insumos típicos no están registrados.
// Exige inventory.manage (el resultado sirve para crear insumos y guardar kits); el catálogo se lee con la sesión de la persona. Mismo feature, topes y cobro que el modo consulta.
// Tope diario y mensual por clínica (feature «material_suggest»); 1 crédito de IA por sugerencia, cobrado solo si la IA respondió con algo legible.
import { createClient } from "npm:@supabase/supabase-js@2";
import { requireUser } from "../_shared/auth.ts";
import { makeCors } from "../_shared/cors.ts";
import { inicioDiaUTC, inicioMesUTC } from "../_shared/ai-quota.ts";
import { FISCAL_EXTRACT_MODEL, FISCAL_EXTRACT_MAX_TOKENS, FISCAL_EXTRACT_TIMEOUT_MS, costoEstimadoUsd } from "../_shared/fiscal-core.mjs";
import {
  MATERIAL_SUGGEST_FEATURE, MATERIAL_SYSTEM, MATERIAL_SCHEMA, esUuid, topesMaterialDeEntorno, evaluarTopeMaterial,
  prepararInventario, construirTextoMaterial, leerSugerencia,
  KIT_SYSTEM, KIT_SCHEMA, MAX_CATALOGO_ENVIADO, prepararCatalogo, construirTextoKit, leerKit,
} from "../_shared/material-suggest-core.mjs";

const SB_URL = Deno.env.get("SUPABASE_URL") || Deno.env.get("SB_URL") || "";
const SB_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") || Deno.env.get("SB_ANON_KEY") || "";
const SB_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || Deno.env.get("SB_SERVICE_ROLE_KEY") || "";
const admin = createClient(SB_URL, SB_SERVICE_ROLE_KEY);
// Igual que el resto de SMYL: mientras no se active el cobro de consumibles, el consumo se mide (meter_only) sin bloquear.
const CONSUMABLES_ENFORCED = (Deno.env.get("SMYL_CONSUMABLES_ENFORCED") || "false") === "true";
const MAX_BODY = 2_000;

// deno-lint-ignore no-explicit-any
type Json = Record<string, any>;
const json = (cors: Record<string, string>, status: number, body: Json) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" } });

async function medir(tenantId: string, r: { ok: boolean; id: string | null; usage: Json | null; ms: number; stop: string | null }, prefijo = "mat") {
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.round(v) : null);
  const { error } = await admin.from("smyl_ai_usage_log").insert({
    tenant_id: tenantId, feature: MATERIAL_SUGGEST_FEATURE, model: FISCAL_EXTRACT_MODEL, request_id: r.id ? `${prefijo}:${r.id}`.slice(0, 120) : null, outcome: r.ok ? "ok" : "error",
    input_tokens: n(r.usage?.input_tokens), output_tokens: n(r.usage?.output_tokens), cache_read_tokens: n(r.usage?.cache_read_input_tokens),
    cache_write_tokens: n(r.usage?.cache_creation_input_tokens), duration_ms: n(r.ms), stop_reason: r.stop ? r.stop.slice(0, 40) : null,
    estimated_cost_usd: costoEstimadoUsd(FISCAL_EXTRACT_MODEL, r.usage),
  });
  if (error) console.error("[material-suggest] no se pudo medir la IA:", error.message);
}

// ───────── Modo service_kit ─────────
// Orden: permiso (manage) → servicio → catálogo → ¿IA configurada? → topes y créditos → IA → medir → cobro.
async function modoKit(req: Request, CORS: Record<string, string>, tenantId: string, body: Json) {
  if (!esUuid(body.service_id)) return json(CORS, 400, { ok: false, code: "bad_request", error: "Elige un servicio válido." });
  const serviceId: string = body.service_id;

  // Permiso decidido en el servidor con la sesión de la persona. Solo inventory.read NO alcanza.
  const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
  const asUser = createClient(SB_URL, SB_ANON_KEY, { global: { headers: { Authorization: `Bearer ${jwt}` } } });
  const permiso = await asUser.rpc("smyl_has_permission", { p_tenant_id: tenantId, p_permission: "inventory.manage" });
  if (permiso.error) return json(CORS, 503, { ok: false, code: "unavailable", error: "No se pudo verificar tu permiso. Intenta de nuevo." });
  if (permiso.data !== true) return json(CORS, 403, { ok: false, code: "forbidden", error: "Tu rol no permite administrar el inventario." });

  // Servicio activo de ESTA clínica.
  const { data: servicio, error: errServicio } = await admin.from("smyl_services").select("name,category,consulta_tipo").eq("tenant_id", tenantId).eq("id", serviceId).eq("active", true).maybeSingle();
  if (errServicio) return json(CORS, 503, { ok: false, code: "unavailable", error: "No se pudo leer el servicio. Intenta de nuevo." });
  if (!servicio) return json(CORS, 400, { ok: false, code: "bad_request", error: "El servicio no existe o está inactivo." });

  // Catálogo de insumos activos, con la sesión de la persona (la política de la tabla impone el permiso). Sin existencias ni costos. Catálogo vacío: la IA igual puede avisar qué falta.
  const cat = await asUser.from("smyl_inventory_items").select("id,name,unit,category").eq("tenant_id", tenantId).eq("active", true).order("name", { ascending: true }).limit(MAX_CATALOGO_ENVIADO * 3);
  if (cat.error && cat.error.code === "42501") return json(CORS, 403, { ok: false, code: "forbidden", error: "Tu rol no permite administrar el inventario." });
  if (cat.error) return json(CORS, 503, { ok: false, code: "unavailable", error: "No se pudo leer el catálogo de insumos. Intenta de nuevo." });
  const catalogo = prepararCatalogo(cat.data);

  const aiKey = Deno.env.get("ANTHROPIC_API_KEY");
  if (!aiKey) return json(CORS, 503, { ok: false, code: "ai_not_configured", error: "La IA no está configurada todavía. Arma el kit a mano." });

  const ahora = new Date();
  const [dia, mes] = await Promise.all(
    [inicioDiaUTC(ahora), inicioMesUTC(ahora)].map((desde) =>
      admin.from("smyl_ai_usage_log").select("id", { count: "exact", head: true }).eq("tenant_id", tenantId).eq("feature", MATERIAL_SUGGEST_FEATURE).gte("created_at", desde)),
  );
  const tope = evaluarTopeMaterial(dia.count || 0, mes.count || 0, topesMaterialDeEntorno(Deno.env));
  if (!tope.permitido) return json(CORS, 429, { ok: false, code: "quota", error: tope.mensaje });
  if (CONSUMABLES_ENFORCED) {
    const { data: wallet } = await admin.from("smyl_wallets").select("balance_units").eq("tenant_id", tenantId).eq("resource", "ai_credits").maybeSingle();
    if (!wallet || Number(wallet.balance_units) < 1) return json(CORS, 402, { ok: false, code: "credits", error: "No hay créditos de IA suficientes. Arma el kit a mano." });
  }

  const inicio = Date.now();
  let message: Json | null = null;
  try {
    const resp = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST", signal: AbortSignal.timeout(FISCAL_EXTRACT_TIMEOUT_MS),
      headers: { "content-type": "application/json", "x-api-key": aiKey, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({
        model: FISCAL_EXTRACT_MODEL, max_tokens: FISCAL_EXTRACT_MAX_TOKENS, system: KIT_SYSTEM,
        messages: [{ role: "user", content: [{ type: "text", text: construirTextoKit(servicio, catalogo) }] }],
        output_config: { effort: "low", format: { type: "json_schema", schema: KIT_SCHEMA } },
      }),
    });
    const m = await resp.json().catch(() => ({}));
    if (resp.ok) message = m;
    else {
      const detalle = `${resp.status} ${String(m?.error?.type || "")}: ${String(m?.error?.message || "").replace(/\s+/g, " ").slice(0, 240)}`.trim();
      console.error("[material-suggest] la IA rechazó la solicitud del kit:", detalle);
    }
  } catch { console.error("[material-suggest] no se pudo contactar a la IA"); }
  const ms = Date.now() - inicio;

  const texto = message && Array.isArray(message.content) ? message.content.filter((b: Json) => b?.type === "text").map((b: Json) => b.text).join("") : "";
  const kit = message ? leerKit(texto, catalogo) : null;
  await medir(tenantId, { ok: !!kit, id: message?.id || null, usage: message?.usage || null, ms, stop: message ? (typeof message.stop_reason === "string" ? message.stop_reason : null) : "error" }, "kit");
  // Sin respuesta legible de la IA: no se cobra.
  if (!kit) return json(CORS, 502, { ok: false, code: "ai_error", error: "La IA no dio una respuesta clara. Arma el kit a mano." });

  // 1 crédito por propuesta (también si ambos arreglos vienen vacíos: la IA respondió).
  const { error: errConsumo } = await admin.rpc("smyl_consume", {
    p_tenant_id: tenantId, p_resource: "ai_credits", p_quantity_units: 1, p_idempotency_key: `material-suggest:kit:${message?.id || crypto.randomUUID()}`,
    p_source_type: MATERIAL_SUGGEST_FEATURE, p_source_id: null, p_provider: "anthropic", p_provider_model: FISCAL_EXTRACT_MODEL,
    p_metadata: { mode: "service_kit", token_usage: message?.usage || null, estimated_cost_usd: costoEstimadoUsd(FISCAL_EXTRACT_MODEL, message?.usage), outcome: "ok", renglones: kit.items.length, faltantes: kit.missing.length },
    p_enforce: CONSUMABLES_ENFORCED,
  });
  if (errConsumo) console.error("[material-suggest] no se pudo registrar el consumo del kit:", errConsumo.message);
  return json(CORS, 200, { ok: true, items: kit.items, missing: kit.missing });
}

Deno.serve(async (req: Request) => {
  const CORS = makeCors(req);
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json(CORS, 405, { ok: false, code: "bad_request", error: "Método no permitido." });
  const { user, tenantId, response: authError } = await requireUser(req, CORS);
  if (authError) return authError;
  if (!user || !tenantId) return json(CORS, 401, { ok: false, code: "unauthorized", error: "Necesitas iniciar sesión." });

  const raw = await req.text();
  if (raw.length > MAX_BODY) return json(CORS, 400, { ok: false, code: "bad_request", error: "Solicitud inválida." });
  let body: Json;
  try { body = JSON.parse(raw); } catch { return json(CORS, 400, { ok: false, code: "bad_request", error: "Solicitud inválida." }); }
  // El modo se valida antes que todo lo demás; sin modo (o «consulta») todo sigue como siempre.
  const modo = body && typeof body === "object" ? body.mode : undefined;
  if (modo !== undefined && modo !== "consulta" && modo !== "service_kit") return json(CORS, 400, { ok: false, code: "bad_request", error: "Modo no reconocido." });
  if (modo === "service_kit") return await modoKit(req, CORS, tenantId, body);
  if (!body || typeof body !== "object" || !esUuid(body.service_id) || !esUuid(body.location_id)) {
    return json(CORS, 400, { ok: false, code: "bad_request", error: "Elige un servicio y una ubicación válidos." });
  }
  const serviceId: string = body.service_id, locationId: string = body.location_id;

  // Permiso decidido en el servidor con la sesión de la persona (el dueño pasa por smyl_has_permission).
  const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
  const asUser = createClient(SB_URL, SB_ANON_KEY, { global: { headers: { Authorization: `Bearer ${jwt}` } } });
  const permisos = await Promise.all(["inventory.read", "inventory.manage"].map((permiso) => asUser.rpc("smyl_has_permission", { p_tenant_id: tenantId, p_permission: permiso })));
  if (permisos.some((p) => p.error)) return json(CORS, 503, { ok: false, code: "unavailable", error: "No se pudo verificar tu permiso. Intenta de nuevo." });
  if (!permisos.some((p) => p.data === true)) return json(CORS, 403, { ok: false, code: "forbidden", error: "Tu rol no permite consultar el inventario." });

  // Servicio activo de ESTA clínica (catálogo; no es dato de pacientes).
  const { data: servicio, error: errServicio } = await admin.from("smyl_services").select("name,category,consulta_tipo").eq("tenant_id", tenantId).eq("id", serviceId).eq("active", true).maybeSingle();
  if (errServicio) return json(CORS, 503, { ok: false, code: "unavailable", error: "No se pudo leer el servicio. Intenta de nuevo." });
  if (!servicio) return json(CORS, 400, { ok: false, code: "bad_request", error: "El servicio no existe o está inactivo." });

  // La ubicación debe ser de la clínica y visible para quien llama (alcance por sucursal); no se distingue «no existe» de «no la ves».
  const visible = await asUser.rpc("smyl_inventory_location_visible", { t: tenantId, p_location_id: locationId });
  if (visible.error) return json(CORS, 503, { ok: false, code: "unavailable", error: "No se pudo verificar la ubicación. Intenta de nuevo." });
  if (visible.data !== true) return json(CORS, 403, { ok: false, code: "forbidden", error: "No tienes acceso a esa ubicación." });

  const snap = await asUser.rpc("smyl_inventory_snapshot", { p_location_id: locationId });
  // Un rol con inventory.manage sin inventory.read no puede leer el inventario: eso es falta de permiso, no una falla.
  if (snap.error && snap.error.code === "42501") return json(CORS, 403, { ok: false, code: "forbidden", error: "Tu rol no permite consultar el inventario." });
  if (snap.error) return json(CORS, 503, { ok: false, code: "unavailable", error: "No se pudo leer el inventario. Intenta de nuevo." });
  const items = prepararInventario(snap.data);
  // Sin insumos con existencia no hay nada que sugerir: no se llama a la IA ni se cobra.
  if (!items.length) return json(CORS, 200, { ok: false, code: "no_inventory", error: "No hay insumos con existencia en esta ubicación." });

  const aiKey = Deno.env.get("ANTHROPIC_API_KEY");
  if (!aiKey) return json(CORS, 503, { ok: false, code: "ai_not_configured", error: "La IA no está configurada todavía. Captura el material a mano." });

  const ahora = new Date();
  const [dia, mes] = await Promise.all(
    [inicioDiaUTC(ahora), inicioMesUTC(ahora)].map((desde) =>
      admin.from("smyl_ai_usage_log").select("id", { count: "exact", head: true }).eq("tenant_id", tenantId).eq("feature", MATERIAL_SUGGEST_FEATURE).gte("created_at", desde)),
  );
  const tope = evaluarTopeMaterial(dia.count || 0, mes.count || 0, topesMaterialDeEntorno(Deno.env));
  if (!tope.permitido) return json(CORS, 429, { ok: false, code: "quota", error: tope.mensaje });
  if (CONSUMABLES_ENFORCED) {
    const { data: wallet } = await admin.from("smyl_wallets").select("balance_units").eq("tenant_id", tenantId).eq("resource", "ai_credits").maybeSingle();
    if (!wallet || Number(wallet.balance_units) < 1) return json(CORS, 402, { ok: false, code: "credits", error: "No hay créditos de IA suficientes. Captura el material a mano." });
  }

  const inicio = Date.now();
  let message: Json | null = null;
  try {
    const resp = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST", signal: AbortSignal.timeout(FISCAL_EXTRACT_TIMEOUT_MS),
      headers: { "content-type": "application/json", "x-api-key": aiKey, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({
        model: FISCAL_EXTRACT_MODEL, max_tokens: FISCAL_EXTRACT_MAX_TOKENS, system: MATERIAL_SYSTEM,
        messages: [{ role: "user", content: [{ type: "text", text: construirTextoMaterial(servicio, items) }] }],
        output_config: { effort: "low", format: { type: "json_schema", schema: MATERIAL_SCHEMA } },
      }),
    });
    const m = await resp.json().catch(() => ({}));
    if (resp.ok) message = m;
    else {
      // Solo tipo y mensaje del error de la API (nunca el inventario ni el servicio).
      const detalle = `${resp.status} ${String(m?.error?.type || "")}: ${String(m?.error?.message || "").replace(/\s+/g, " ").slice(0, 240)}`.trim();
      console.error("[material-suggest] la IA rechazó la solicitud:", detalle);
    }
  } catch { console.error("[material-suggest] no se pudo contactar a la IA"); }
  const ms = Date.now() - inicio;

  const texto = message && Array.isArray(message.content) ? message.content.filter((b: Json) => b?.type === "text").map((b: Json) => b.text).join("") : "";
  const sugerencia = message ? leerSugerencia(texto, items) : null;
  await medir(tenantId, { ok: !!sugerencia, id: message?.id || null, usage: message?.usage || null, ms, stop: message ? (typeof message.stop_reason === "string" ? message.stop_reason : null) : "error" });
  // Sin respuesta legible de la IA: no se cobra.
  if (!sugerencia) return json(CORS, 502, { ok: false, code: "ai_error", error: "La IA no dio una respuesta clara. Captura el material a mano." });

  // 1 crédito por sugerencia (también si no hubo renglones: la IA respondió). Si falla el registro no se pierde la sugerencia.
  const { error: errConsumo } = await admin.rpc("smyl_consume", {
    p_tenant_id: tenantId, p_resource: "ai_credits", p_quantity_units: 1, p_idempotency_key: `material-suggest:${message?.id || crypto.randomUUID()}`,
    p_source_type: MATERIAL_SUGGEST_FEATURE, p_source_id: null, p_provider: "anthropic", p_provider_model: FISCAL_EXTRACT_MODEL,
    p_metadata: { token_usage: message?.usage || null, estimated_cost_usd: costoEstimadoUsd(FISCAL_EXTRACT_MODEL, message?.usage), outcome: "ok", renglones: sugerencia.length },
    p_enforce: CONSUMABLES_ENFORCED,
  });
  if (errConsumo) console.error("[material-suggest] no se pudo registrar el consumo:", errConsumo.message);
  return json(CORS, 200, { ok: true, items: sugerencia });
});
