// supabase/functions/radiograph-sam-lab/index.ts
//
// Motor remoto OPCIONAL del laboratorio de segmentación (segmentacion-rx-lab.html): SAM 3 en Replicate, con prompt de texto.
// Sólo para comparar contra el motor local. Reglas: apagado salvo RADIOGRAPH_SAM_LAB=1; sólo la persona titular de la clínica;
// la imagen se manda por confirmación explícita, sin paciente y sin guardarse (esta función no escribe en ninguna tabla).
import { requireUser } from "../_shared/auth.ts";
import { makeCors } from "../_shared/cors.ts";
import { checkLimitClinicaPorHora, checkLimitSinConsumir } from "../_shared/limits.ts";
import {
  LabError, MAX_BODY_CHARS, cancelPrediction, checkAccess, createPrediction, getStatus, parseGlobalHourlyLimit, parseHourlyLimit, parsePredictionId, parseStartBody, resolveVersion, signPrediction, verifyPrediction,
} from "../_shared/replicate-sam-lab.ts";

const LIMITE_POR_HORA = parseHourlyLimit(Deno.env.get("RADIOGRAPH_SAM_LAB_HOURLY_LIMIT"));
const LIMITE_GLOBAL_POR_HORA = parseGlobalHourlyLimit(Deno.env.get("RADIOGRAPH_SAM_LAB_GLOBAL_HOURLY_LIMIT"));

// Lee el cuerpo por trozos y corta al pasar el tope, aunque falte content-length.
async function readBodyText(req: Request, maxChars: number): Promise<string> {
  if (!req.body) return "";
  const reader = req.body.getReader(), decoder = new TextDecoder();
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    text += decoder.decode(value, { stream: true });
    if (text.length > maxChars) { await reader.cancel(); throw new LabError(413, "La imagen es demasiado grande."); }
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
    const token = Deno.env.get("REPLICATE_API_TOKEN") || "";
    // Las banderas se comprueban antes de gastar nada; la autorización por clínica, después de autenticar.
    const early = checkAccess({ flag: Deno.env.get("RADIOGRAPH_SAM_LAB"), token, userId: "x", tenantId: "x", allowList: "x" });
    if (early) return reply(early.status, { error: early.message });
    const auth = await requireUser(req, cors);
    if (auth.response || !auth.user) return auth.response as Response;
    const denied = checkAccess({ flag: "1", token, userId: auth.user.id, tenantId: auth.tenantId, allowList: Deno.env.get("RADIOGRAPH_SAM_LAB_TENANTS") });
    if (denied) return reply(denied.status, { error: denied.message });
    const tenantId = auth.tenantId as string;

    const declared = Number(req.headers.get("content-length") || "0");
    if (declared > MAX_BODY_CHARS) throw new LabError(413, "La imagen es demasiado grande.");
    const raw = await readBodyText(req, MAX_BODY_CHARS);
    let body: Record<string, unknown>;
    try { body = JSON.parse(raw); } catch { throw new LabError(400, "Solicitud inválida."); }
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new LabError(400, "Solicitud inválida.");

    const deps = {
      fetch: fetch.bind(globalThis), token, version: resolveVersion(Deno.env.get("RADIOGRAPH_SAM_LAB_VERSION")),
      log: (e: Record<string, unknown>) => console.log("[radiograph-sam-lab]", JSON.stringify(e)),
    };
    const action = body.action;

    if (action === "start") {
      const request = parseStartBody(body); // valida confirmación, imagen y texto antes de gastar cupo
      // La clínica debe existir, estar activa y con plan vigente. OJO: una cuenta recién registrada SÍ pasa (el alta crea la fila con un mes de prueba); el freno real al gasto son los topes de abajo.
      const plan = await checkLimitSinConsumir(tenantId, cors);
      if (!plan.allowed) return plan.response as Response;
      const limit = await checkLimitClinicaPorHora(tenantId, cors, { prefijo: "rx-sam-lab", limite: LIMITE_POR_HORA });
      if (!limit.allowed) return limit.response as Response;
      // Tope global (todas las clínicas): cuenta como «clínica» fija. Se cobra después del tope por clínica para no gastarlo con rechazos.
      const global = await checkLimitClinicaPorHora("global", cors, { prefijo: "rx-sam-lab-global", limite: LIMITE_GLOBAL_POR_HORA });
      if (!global.allowed) return reply(429, { error: "El motor remoto alcanzó su tope general por hora. Intenta más tarde." });
      const { id, version } = await createPrediction(deps, request);
      return reply(200, { predictionId: id, ticket: await signPrediction(token, id, tenantId), version });
    }
    if (action === "status" || action === "cancel") {
      const id = parsePredictionId(body);
      await verifyPrediction(token, id, tenantId, body.ticket);
      if (action === "status") return reply(200, await getStatus(deps, id));
      await cancelPrediction(deps, id); return reply(200, { ok: true });
    }
    return reply(400, { error: "Acción no reconocida." });
  } catch (e) {
    if (e instanceof LabError) return reply(e.status, { error: e.message });
    console.error("[radiograph-sam-lab] error inesperado:", (e as Error)?.name);
    return reply(500, { error: "No se pudo completar la solicitud." });
  }
});
