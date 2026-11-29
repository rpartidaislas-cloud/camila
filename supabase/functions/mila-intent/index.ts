// MILA · entiende una frase libre y propone QUÉ ABRIR (lista cerrada, ver _shared/mila-intent-core.mjs).
// Recibe {text, screen, has_patient}. No recibe datos de pacientes ni toca la base: solo la frase que dijo el usuario.
// Respuesta: {action, patient_query, reply}. El navegador valida otra vez y abre la pantalla con los permisos de siempre.
import { requireUser } from "../_shared/auth.ts";
import { makeCors } from "../_shared/cors.ts";
import { ESQUEMA, INSTRUCCIONES, limpiarTexto, sanearRespuesta } from "../_shared/mila-intent-core.mjs";

const OPENAI_API_KEY = Deno.env.get("OPENAI_API_KEY") || "";
const MODEL = Deno.env.get("OPENAI_MILA_INTENT_MODEL") || Deno.env.get("OPENAI_MILA_NOTE_MODEL") || "gpt-5-mini";

Deno.serve(async (req: Request) => {
  const CORS = makeCors(req);
  const json = (status: number, body: unknown): Response =>
    new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json; charset=utf-8" } });
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json(405, { error: "Método no permitido." });
  const { user, tenantId, response: authError } = await requireUser(req, CORS);
  if (authError) return authError;
  if (!user || !tenantId) return json(401, { error: "Necesitas iniciar sesión." });
  if (!OPENAI_API_KEY) return json(503, { error: "MILA no está disponible por ahora." });

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json(400, { error: "Body inválido." }); }
  const text = limpiarTexto(body.text);
  if (!text) return json(400, { error: "Escribe o dicta lo que necesitas." });
  const screen = limpiarTexto(body.screen).slice(0, 40);
  const hasPatient = body.has_patient === true;
  // Fecha y zona del navegador para entender «mañana a las 10»; borrador previo de la cita (sin datos clínicos).
  const now = limpiarTexto(body.now).slice(0, 40);
  const tz = limpiarTexto(body.tz).slice(0, 60);
  const draft = body.draft && typeof body.draft === "object" ? body.draft as Record<string, unknown> : null;
  const draftText = draft
    ? `\nBorrador previo: paciente="${limpiarTexto(draft.patient_query).slice(0, 80)}", cuando="${limpiarTexto(draft.when).slice(0, 20)}", servicio="${limpiarTexto(draft.service_query).slice(0, 60)}".`
    : "";

  try {
    const response = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${OPENAI_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: MODEL,
        messages: [
          { role: "system", content: INSTRUCCIONES },
          { role: "user", content: `Pantalla: ${screen || "desconocida"}. Paciente abierto: ${hasPatient ? "sí" : "no"}. Ahora: ${now || "desconocido"} (${tz || "zona desconocida"}).${draftText}\nFrase: ${text}` },
        ],
        response_format: { type: "json_schema", json_schema: ESQUEMA },
      }),
      signal: AbortSignal.timeout(12000),
    });
    if (!response.ok) throw new Error(`OpenAI ${response.status}`);
    const raw = await response.json();
    const content = raw?.choices?.[0]?.message?.content;
    let parsed: unknown = null;
    try { parsed = JSON.parse(String(content || "")); } catch { /* respuesta no válida: se trata como «none» */ }
    return json(200, sanearRespuesta(parsed));
  } catch (error) {
    console.error("[mila-intent]", error instanceof Error ? error.message : error);
    return json(502, { error: "MILA no pudo interpretar la frase. Usa los botones o inténtalo de nuevo." });
  }
});
