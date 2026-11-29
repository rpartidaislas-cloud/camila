// Contrato de «mila-intent»: la IA solo PROPONE una acción de una lista cerrada; lo que no esté en la lista se descarta.
// MILA navega (abre pantallas); nunca guarda, cobra ni crea nada desde aquí.
export const ACCIONES = [
  "diagnosis", "plan", "quote", "billing", "files", "history", "note", "patient",
  "appointment", "agenda", "simulation", "patients", "home",
];
export const MAX_TEXTO = 300;

export function limpiarTexto(valor) {
  return String(valor ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_TEXTO);
}

export function sanearRespuesta(crudo) {
  const o = crudo && typeof crudo === "object" ? crudo : {};
  const accion = ACCIONES.includes(o.action) ? o.action : "none";
  const consulta = limpiarTexto(o.patient_query).slice(0, 80);
  const respuesta = limpiarTexto(o.reply).slice(0, 200);
  return { action: accion, patient_query: accion === "none" ? "" : consulta, reply: respuesta };
}

export const INSTRUCCIONES = `Eres el enrutador de órdenes de MILA, asistente de una clínica dental. Recibes UNA frase dicha por el personal y la pantalla donde está.
Devuelve la acción que quiere abrir, SOLO de esta lista: ${ACCIONES.join(", ")}.
- diagnosis: diagnóstico, exploración, odontograma. plan: plan de tratamiento. quote: cotización/presupuesto. billing: cobros, saldo, anticipo, pagos.
- files: radiografías, fotos, archivos. history: historia clínica. note: nota de evolución o dictar nota. patient: abrir el expediente.
- appointment: crear/agendar una cita. agenda: ver agenda o citas. simulation: nueva simulación de sonrisa. patients: lista de pacientes. home: inicio.
- patient_query: SOLO el nombre del paciente si lo mencionó (sin título ni verbos); vacío si no lo dijo. No inventes nombres.
- Si la frase no pide abrir nada de la lista, o es ambigua, action="none" y en reply una pregunta corta en español para aclarar.
No des consejos clínicos, no ejecutes nada, no respondas otra cosa. Responde solo el JSON.`;

export const ESQUEMA = {
  name: "mila_intent",
  strict: true,
  schema: {
    type: "object",
    additionalProperties: false,
    properties: {
      action: { type: "string", enum: [...ACCIONES, "none"] },
      patient_query: { type: "string" },
      reply: { type: "string" },
    },
    required: ["action", "patient_query", "reply"],
  },
};
