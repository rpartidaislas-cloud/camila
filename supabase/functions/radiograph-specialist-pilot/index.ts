// supabase/functions/radiograph-specialist-pilot/index.ts
//
// PILOTO CERRADO de análisis radiográfico especializado: Claude describe una imagen de PRUEBA (sin datos de pacientes) con un prompt por
// modalidad guardado en el servidor y devuelve señales candidatas descriptivas, sólo para la persona profesional. Nada se guarda: esta
// función no guarda imagen, salida ni registro de uso (sólo el contador de topes por hora, sin contenido). Reglas: apagada salvo RADIOGRAPH_SPECIALIST_PILOT=1; requiere
// ANTHROPIC_API_KEY; sólo la persona titular y sólo clínicas de la lista RADIOGRAPH_SPECIALIST_PILOT_TENANTS (nunca «*»).
import { requireUser } from "../_shared/auth.ts";
import { makeCors } from "../_shared/cors.ts";
import { checkLimitClinicaPorHora, checkLimitSinConsumir } from "../_shared/limits.ts";
import {
  MAX_BODY_CHARS, PilotError, analyze, checkAccess, parseBody, parseGlobalHourlyLimit, parseHourlyLimit, promptFor,
} from "../_shared/radiograph-specialist-pilot.ts";

const LIMITE_POR_HORA = parseHourlyLimit(Deno.env.get("RADIOGRAPH_SPECIALIST_PILOT_HOURLY_LIMIT"));
const LIMITE_GLOBAL_POR_HORA = parseGlobalHourlyLimit(Deno.env.get("RADIOGRAPH_SPECIALIST_PILOT_GLOBAL_HOURLY_LIMIT"));

// Lee el cuerpo por trozos y corta al pasar el tope, aunque falte content-length.
async function readBodyText(req: Request, maxChars: number): Promise<string> {
  if (!req.body) return "";
  const reader = req.body.getReader(), decoder = new TextDecoder();
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    text += decoder.decode(value, { stream: true });
    if (text.length > maxChars) { await reader.cancel(); throw new PilotError(413, "La imagen es demasiado grande (máximo 5 MB)."); }
  }
  return text + decoder.decode();
}

Deno.serve(async (req: Request) => {
  const cors = makeCors(req);
  const reply = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" } });

  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (req.method !== "POST") return reply(405, { error: "Método no permitido." });

  try {
    const apiKey = Deno.env.get("ANTHROPIC_API_KEY") || "";
    // Bandera y clave se comprueban antes de gastar nada; la autorización por clínica, después de autenticar.
    const early = checkAccess({ flag: Deno.env.get("RADIOGRAPH_SPECIALIST_PILOT"), apiKey, userId: "x", tenantId: "x", allowList: "x" });
    if (early) return reply(early.status, { error: early.message });
    const auth = await requireUser(req, cors);
    if (auth.response || !auth.user) return auth.response as Response;
    const denied = checkAccess({ flag: "1", apiKey, userId: auth.user.id, tenantId: auth.tenantId, allowList: Deno.env.get("RADIOGRAPH_SPECIALIST_PILOT_TENANTS") });
    if (denied) return reply(denied.status, { error: denied.message });
    const tenantId = auth.tenantId as string;

    const declared = Number(req.headers.get("content-length") || "0");
    if (declared > MAX_BODY_CHARS) throw new PilotError(413, "La imagen es demasiado grande (máximo 5 MB).");
    const raw = await readBodyText(req, MAX_BODY_CHARS);
    let body: unknown;
    try { body = JSON.parse(raw); } catch { throw new PilotError(400, "Solicitud inválida."); }
    const request = parseBody(body); // valida confirmación, esquema exacto, firma de bytes y tamaño antes de gastar cupo
    promptFor(request.modality); // 503 si la modalidad aún es un marcador: sin gastar cupo ni llamar al proveedor

    // La clínica debe existir, estar activa y con plan vigente. OJO: una cuenta recién registrada SÍ pasa; el freno real al gasto son los topes de abajo.
    const plan = await checkLimitSinConsumir(tenantId, cors);
    if (!plan.allowed) return plan.response as Response;
    const limit = await checkLimitClinicaPorHora(tenantId, cors, { prefijo: "rx-specialist-pilot", limite: LIMITE_POR_HORA });
    if (!limit.allowed) return limit.response as Response;
    // Tope global (todas las clínicas): se cobra después del tope por clínica para no gastarlo con rechazos.
    const global = await checkLimitClinicaPorHora("global", cors, { prefijo: "rx-specialist-pilot-global", limite: LIMITE_GLOBAL_POR_HORA });
    if (!global.allowed) return reply(429, { error: "El piloto alcanzó su tope general por hora. Intenta más tarde." });

    // Los registros llevan sólo códigos y categorías: nunca la imagen, el base64, la salida ni texto alguno.
    const result = await analyze({ fetch: fetch.bind(globalThis), apiKey, debug: Deno.env.get("RADIOGRAPH_SPECIALIST_PILOT_DEBUG") === "1", log: (e) => console.log("[radiograph-specialist-pilot]", JSON.stringify(e)) }, request);
    if (!result.ok) {
      console.log("[radiograph-specialist-pilot]", JSON.stringify({ event: "output_rejected", category: result.category, modality: request.modality }));
      // La categoría es un NOMBRE de una lista cerrada del filtro (nunca texto de la salida): sirve para afinar el prompt.
      return reply(200, { ok: false, code: result.code, message: result.message, category: result.category, ...(result.token !== undefined ? { token: result.token } : {}) });
    }
    console.log("[radiograph-specialist-pilot]", JSON.stringify({ event: "analysis_ok", modality: request.modality }));
    return reply(200, result.payload);
  } catch (e) {
    if (e instanceof PilotError) return reply(e.status, { error: e.message });
    console.error("[radiograph-specialist-pilot] error inesperado:", (e as Error)?.name);
    return reply(500, { error: "No se pudo completar la solicitud." });
  }
});
