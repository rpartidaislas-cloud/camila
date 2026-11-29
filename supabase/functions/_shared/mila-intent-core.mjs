// Contrato de «mila-intent»: la IA solo PROPONE una acción de una lista cerrada; lo que no esté en la lista se descarta.
// MILA navega (abre pantallas); nunca guarda, cobra ni crea nada desde aquí.
export const ACCIONES = [
  "diagnosis", "impression", "interview", "periodontal", "guided_photos", "radiograph", "plan", "quote", "billing", "files", "history", "note", "patient",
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
  // Cita por voz: fecha/hora local «AAAA-MM-DDTHH:MM» (se descarta si no tiene ese formato exacto) y el servicio pedido.
  const cuando = typeof o.when === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(o.when.trim()) && !Number.isNaN(Date.parse(o.when.trim())) ? o.when.trim() : "";
  const servicio = limpiarTexto(o.service_query).slice(0, 60);
  const esCita = accion === "appointment";
  return { action: accion, patient_query: accion === "none" ? "" : consulta, when: esCita ? cuando : "", service_query: esCita ? servicio : "", reply: respuesta };
}

export const INSTRUCCIONES = `Eres el enrutador de órdenes de MILA, asistente de una clínica dental. Recibes UNA frase dicha por el personal y la pantalla donde está.
Devuelve la acción que quiere abrir, SOLO de esta lista: ${ACCIONES.join(", ")}.
- diagnosis: diagnóstico, exploración, odontograma. impression: dictar o escribir la conclusión/impresión diagnóstica. plan: plan de tratamiento. quote: cotización/presupuesto. billing: cobros, saldo, anticipo, pagos.
- files: ver radiografías, fotos, archivos. radiograph: SUBIR/cargar una radiografía nueva. interview: entrevista de historia clínica con MILA (QR al paciente). periodontal: periodontograma/sondaje. guided_photos: serie de fotos guiadas. history: historia clínica. note: nota de evolución o dictar nota. patient: abrir el expediente.
- appointment: crear/agendar una cita. agenda: ver agenda o citas. simulation: nueva simulación de sonrisa. patients: lista de pacientes. home: inicio.
- Para appointment: when = fecha y hora local en formato AAAA-MM-DDTHH:MM, calculada con la fecha y hora actuales que se te dan («mañana», «el viernes», «a las 10» sin am/pm = hora laboral razonable: 8 a 19 h). Vacío si no la dijo o es ambigua. service_query = servicio pedido (p. ej. limpieza), vacío si no lo dijo.
- Si se te da un borrador previo (draft), la frase nueva COMPLETA lo que falta: conserva los datos del borrador que la frase no cambie.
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
      when: { type: "string" },
      service_query: { type: "string" },
      reply: { type: "string" },
    },
    required: ["action", "patient_query", "when", "service_query", "reply"],
  },
};
