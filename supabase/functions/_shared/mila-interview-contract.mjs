// MILA · Entrevista (historia clínica) y exploración dictada desde el celular.
// Contrato puro (sin red ni Deno) para que se pueda probar en Node: esquemas que se piden al modelo,
// prompts y normalización/validación de lo que devuelve. Lo que el modelo diga NUNCA se guarda en el
// expediente directamente: se convierte en un borrador que el dentista revisa en la computadora.

export const HISTORY_SECTIONS = ['alerts', 'allergies', 'conditions', 'medications', 'surgeries', 'dental', 'habits'];
export const SECTION_LABELS = {
  alerts: 'Alertas médicas', allergies: 'Alergias', conditions: 'Condiciones médicas', medications: 'Medicamentos',
  surgeries: 'Cirugías y hospitalizaciones', dental: 'Antecedentes dentales', habits: 'Hábitos', emergency_contact: 'Contacto de emergencia', mental_health: 'Salud mental',
};
export const TEETH = [18, 17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27, 28, 48, 47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37, 38].map(String);
export const SURFACES = ['whole', 'M', 'D', 'V', 'L', 'O', 'I'];
export const CONDITION_CODES = ['caries', 'restoration', 'crown', 'endodontics', 'missing', 'implant', 'fracture', 'sealant', 'other'];
const STATUS = ['yes', 'no', 'unknown', 'not_asked'];
const SEVERITY = ['', 'low', 'moderate', 'high'];
const COND_STATUS = ['', 'active', 'controlled', 'resolved', 'unknown'];
const MAX_RECORDS = 20;
const MAX_MENTAL = 8;

/* Salud mental y comodidad en consulta. Lista única: el formulario del paciente (entrevista-inicial.html), la guía de MILA, el
 * extractor y el expediente (smyl-history-model.js) usan estas mismas claves; una prueba vigila que las copias del cliente coincidan.
 * Lo que la persona marque es un PRE-LLENADO: nada entra a la historia hasta que el dentista lo revisa y pulsa «Guardar historia». */
export const COMFORT_OPTIONS = [
  ['ruido_blanco', 'Ruido blanco o música'],
  ['explicar', 'Que le expliquen cada paso antes de hacerlo'],
  ['pausas', 'Pausas durante el tratamiento'],
  ['senal', 'Acordar una señal para detenerse'],
  ['sin_espera', 'Evitar esperas largas'],
  ['acompanante', 'Entrar con un acompañante'],
];
export const COMFORT_KEYS = COMFORT_OPTIONS.map((o) => o[0]);
/* Casillas rápidas de salud mental; «otra condición» va como texto libre. */
export const MENTAL_HEALTH_OPTIONS = ['Ansiedad', 'Depresión'];

const str = { type: 'string' };
const statusProp = { type: 'string', enum: STATUS };
function obj(properties) {
  return { type: 'object', properties, required: Object.keys(properties), additionalProperties: false };
}
function list(items) { return { type: 'array', items }; }

export const HISTORY_SCHEMA = obj({
  alerts: obj({ status: statusProp, items: list(obj({ text: str, quote: str })) }),
  allergies: obj({ status: statusProp, records: list(obj({ substance: str, reaction: str, severity: { type: 'string', enum: SEVERITY }, quote: str })) }),
  conditions: obj({ status: statusProp, records: list(obj({ name: str, diagnosed_at: str, status: { type: 'string', enum: COND_STATUS }, quote: str })) }),
  medications: obj({ status: statusProp, records: list(obj({ name: str, dose: str, frequency: str, reason: str, changed_at: str, quote: str })) }),
  surgeries: obj({ status: statusProp, records: list(obj({ procedure: str, date: str, quote: str })) }),
  dental: obj({ status: statusProp, history_text: str, last_visit: str, quote: str }),
  habits: obj({ status: statusProp, text: str, quote: str }),
  mental_health: obj({ status: statusProp, items: list(obj({ text: str, quote: str })), comfort: list({ type: 'string', enum: COMFORT_KEYS }), comfort_notes: str }),
  emergency_contact: obj({ text: str, quote: str }),
  notes: str,
  follow_ups: list(str),
});

export const EXAM_SCHEMA = obj({
  findings: list(obj({
    tooth: str,
    surface: { type: 'string', enum: SURFACES },
    condition_code: { type: 'string', enum: CONDITION_CODES },
    condition_text: str,
    quote: str,
    uncertain: { type: 'boolean' },
  })),
  general_notes: list(obj({ text: str, quote: str })),
  follow_ups: list(str),
});

export const HISTORY_PROMPT = `Eres MILA, asistente de documentación odontológica en español de México. Recibes la TRANSCRIPCIÓN COMPLETA de una entrevista entre un dentista y su paciente (puede estar desordenada, con interrupciones y sin indicar quién habla).
Si las líneas vienen etiquetadas, «MILA:» es la asistente que pregunta (sus frases NO son datos del paciente) y «Paciente:» es lo que respondió el paciente o su acompañante.
Tu tarea es llenar el borrador de la historia clínica SOLO con lo que el paciente afirmó o el dentista confirmó en voz alta.

Reglas obligatorias:
- No inventes, no infieras y no completes con conocimiento general. Si un dato no se dijo, déjalo vacío.
- status por sección: "yes" si refirió tenerlo; "no" si lo negó explícitamente ("no tomo nada", "ninguna alergia"); "unknown" si dijo que no sabe o no recuerda; "not_asked" si el tema no apareció.
- Si en una pregunta posterior el paciente corrige lo que dijo, usa la versión corregida.
- Un registro por elemento (una alergia, un medicamento, una cirugía…). Usa el nombre tal como se dijo, con ortografía correcta.
- Alergias: severity "high" solo si describe anafilaxia, dificultad para respirar, hinchazón de garganta o hospitalización; "moderate"/"low" solo si se describe; si no, "".
- Medicamentos: dosis y frecuencia solo si se dijeron (ej. "500 mg", "cada 12 horas"). reason = para qué dijo la persona que lo toma, breve y con sus palabras (ej. "la presión"); si no lo dijo, "". Si no recordó el nombre, name = "No recuerda el nombre" (exacto) y conserva reason. Nunca inventes nombres de medicamentos ni dosis.
- Fechas: formato AAAA-MM-DD, o AAAA-MM si solo se dijo mes y año. Si solo hay un año o una fecha relativa ("hace 3 años"), escribe el texto tal cual dicho (ej. "2019", "hace 3 años").
- alerts: condiciones que cambian la atención dental (anticoagulantes, marcapasos, embarazo, bifosfonatos, diabetes descontrolada, hipertensión, problemas de coagulación, cardiopatía, etc.) SOLO si se mencionaron.
- dental.history_text: empieza con «Motivo de consulta: …». Si hay dolor, agrega desde cuándo, intensidad 0-10, localización y qué lo empeora o alivia, solo si se dijeron. Después tratamientos dentales previos, complicaciones con anestesia, sensibilidad o sangrado. Frases clínicas breves.
- mental_health: SOLO si la persona refirió una condición de salud mental (ansiedad, depresión u otra) con sus palabras; items.text es el nombre breve («Ansiedad»). comfort: SOLO las opciones que la persona dijo que le ayudan en consulta (ruido_blanco, explicar, pausas, senal, sin_espera, acompanante); comfort_notes: lo que dijo que le ayuda o prefiere evitar, tal cual. No infieras salud mental de otros datos. Si no quiso responder, status "unknown".
- habits.text: tabaco, alcohol, bruxismo, respiración oral, onicofagia, dieta azucarada, higiene (frecuencia de cepillado, hilo dental) SOLO si se mencionaron.
- quote: fragmento textual breve (máx. 160 caracteres) de la transcripción que respalda el dato. Copia las palabras exactas.
- follow_ups: máximo 6 preguntas concretas que el dentista aún debería hacer o confirmar (ej. "Confirmar dosis del anticoagulante", "Preguntar por alergia a anestésicos locales"). Prioriza la seguridad clínica.
- notes: solo información clínica relevante que no cabe en otra sección; si no hay, "".`;

export const EXAM_PROMPT = `Eres MILA, asistente de documentación odontológica en español de México. Recibes la TRANSCRIPCIÓN de lo que el dentista dictó en voz alta mientras exploraba la boca del paciente.
Convierte el dictado en hallazgos del odontograma con notación FDI (11-18, 21-28, 31-38, 41-48).

Reglas obligatorias:
- Registra SOLO lo dictado. No inventes piezas, superficies ni hallazgos y no hagas diagnósticos propios.
- Convierte números hablados a FDI ("dieciséis" o "uno seis" = 16; "treinta y seis" o "tres seis" = 36). Si la pieza no es clara o no es un número FDI válido, no inventes: usa tooth "" y marca uncertain=true.
- surface: O oclusal, M mesial, D distal, V vestibular/bucal/labial, L lingual/palatina, I incisal, whole si se refiere a toda la pieza o no se dijo la cara. Si se dictan varias caras (ej. "mesio-oclusal"), crea un hallazgo por cara.
- condition_code: caries, restoration (resina, amalgama, obturación), crown, endodontics, missing (ausente), implant, fracture, sealant u other. condition_text: frase breve y clínica tal como se dictó (ej. "Caries oclusal profunda", "Resina desadaptada").
- Si el dentista corrige ("no, perdón, era la 26"), usa la corrección y descarta lo anterior.
- Negaciones ("la 11 sin caries") NO son hallazgos.
- general_notes: observaciones que no son de una pieza (ej. "gingivitis generalizada", "cálculo en sector anteroinferior", "higiene deficiente").
- quote: fragmento textual breve (máx. 160 caracteres) que respalda el hallazgo.
- uncertain=true si hay cualquier ambigüedad.
- follow_ups: máximo 4 puntos que el dentista debería confirmar.`;

// ---------------------------------------------------------------- normalización

function text(v, max = 400) { return String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max); }
export function plain(v) {
  return String(v || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9ñ]+/g, ' ').replace(/\s+/g, ' ').trim();
}
/* La cita debe salir de la transcripción: si no aparece (o casi), el dato queda marcado para revisar. */
export function quoteFound(quote, transcript) {
  const q = plain(quote), t = plain(transcript);
  if (!q) return false;
  if (t.includes(q)) return true;
  const words = q.split(' ').filter((w) => w.length > 2);
  if (!words.length) return false;
  const hits = words.filter((w) => t.includes(w)).length;
  return hits / words.length >= 0.8;
}
/* Claves permitidas de comodidad, sin repetir y en el orden de la lista. */
export function cleanComfort(v) {
  const wanted = new Set(Array.isArray(v) ? v : []);
  return COMFORT_KEYS.filter((k) => wanted.has(k));
}
function status(v) { return STATUS.includes(v) ? v : 'not_asked'; }
function oneOf(v, allowed) { return allowed.includes(v) ? v : ''; }
const DAY = /^\d{4}-\d{2}-\d{2}$/, MONTH = /^\d{4}-\d{2}$/;
function validCalendar(value) {
  const [y, m, d] = value.split('-').map(Number);
  if (y < 1900 || y > 2100 || m < 1 || m > 12) return false;
  if (d === undefined) return true;
  const probe = new Date(Date.UTC(y, m - 1, d));
  return probe.getUTCMonth() === m - 1 && probe.getUTCDate() === d;
}
/* Devuelve [valorParaElCampo, textoSobrante]. Un campo <input type=date|month> solo acepta su formato exacto. */
export function splitDate(value, kind) {
  const v = text(value, 40);
  if (!v) return ['', ''];
  if (kind === 'month') {
    if (MONTH.test(v) && validCalendar(v)) return [v, ''];
    if (DAY.test(v) && validCalendar(v)) return [v.slice(0, 7), ''];
    return ['', v];
  }
  if (DAY.test(v) && validCalendar(v)) return [v, ''];
  return ['', v];
}
function withExtra(primary, extra) { return extra ? `${primary} (${extra})` : primary; }

/* Convierte la salida del modelo en: documento sugerido (mismas claves que smyl-history-model) + evidencias + pendientes. */
export function normalizeHistory(raw, transcript) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const evidence = [];
  const needsReview = [];
  const doc = {};
  const coverage = {};
  function note(section, label, quote) {
    const q = text(quote, 160);
    const found = quoteFound(q, transcript);
    evidence.push({ section, label: text(label, 200), quote: q, verified: found });
    if (!found) needsReview.push(`${SECTION_LABELS[section]}: "${text(label, 80)}" no se encontró textual en la conversación.`);
  }
  function rows(section, input, build) {
    const out = [];
    for (const item of Array.isArray(input) ? input : []) {
      if (out.length >= MAX_RECORDS || !item || typeof item !== 'object') continue;
      const row = build(item);
      if (!row) continue;
      out.push(row);
    }
    return out;
  }
  const docStatus = (s, n) => (n ? 'yes' : s === 'not_asked' ? 'pending' : s === 'yes' ? 'pending' : s);

  const alerts = r.alerts || {};
  const alertItems = rows('alerts', alerts.items, (it) => { const t = text(it.text, 120); if (!t) return null; note('alerts', t, it.quote); return t; });
  doc.alerts = alertItems; doc.alerts_status = docStatus(status(alerts.status), alertItems.length);
  coverage.alerts = status(alerts.status);

  const al = r.allergies || {};
  doc.allergy_records = rows('allergies', al.records, (it) => {
    const substance = text(it.substance, 120); if (!substance) return null;
    note('allergies', substance, it.quote);
    return { substance, reaction: text(it.reaction, 160), severity: oneOf(it.severity, SEVERITY) };
  });
  doc.allergies_status = docStatus(status(al.status), doc.allergy_records.length);
  coverage.allergies = status(al.status);

  const co = r.conditions || {};
  doc.condition_records = rows('conditions', co.records, (it) => {
    const name = text(it.name, 120); if (!name) return null;
    const [diagnosed_at, extra] = splitDate(it.diagnosed_at, 'month');
    note('conditions', name, it.quote);
    return { name: withExtra(name, extra), diagnosed_at, status: oneOf(it.status, COND_STATUS) };
  });
  doc.conditions_status = docStatus(status(co.status), doc.condition_records.length);
  coverage.conditions = status(co.status);

  const me = r.medications || {};
  doc.medication_records = rows('medications', me.records, (it) => {
    let name = text(it.name, 120); if (!name) return null;
    if (plain(name) === plain(MED_NAME_UNKNOWN)) name = MED_NAME_UNKNOWN;
    const [changed_at, extra] = splitDate(it.changed_at, 'date');
    note('medications', name, it.quote);
    return { name: withExtra(name, extra && `desde ${extra}`), dose: text(it.dose, 60), frequency: text(it.frequency, 80), reason: text(it.reason, 80), changed_at };
  });
  doc.medications_status = docStatus(status(me.status), doc.medication_records.length);
  coverage.medications = status(me.status);
  const medFollow = medNameFollowUp(doc.medication_records);

  const su = r.surgeries || {};
  doc.surgery_records = rows('surgeries', su.records, (it) => {
    const procedure = text(it.procedure, 160); if (!procedure) return null;
    const [date, extra] = splitDate(it.date, 'date');
    note('surgeries', procedure, it.quote);
    return { procedure: withExtra(procedure, extra), date };
  });
  doc.surgeries_status = docStatus(status(su.status), doc.surgery_records.length);
  coverage.surgeries = status(su.status);

  const de = r.dental || {};
  const [lastVisit, visitExtra] = splitDate(de.last_visit, 'date');
  let dentalText = text(de.history_text, 1200);
  if (visitExtra) dentalText = [dentalText, `Última visita referida: ${visitExtra}.`].filter(Boolean).join(' ');
  doc.dental_history = dentalText; doc.last_dental_visit = lastVisit;
  doc.dental_status = docStatus(status(de.status), dentalText || lastVisit);
  if (dentalText || lastVisit) note('dental', dentalText || lastVisit, de.quote);
  coverage.dental = status(de.status);

  const ha = r.habits || {};
  doc.habits = text(ha.text, 600);
  doc.habits_status = docStatus(status(ha.status), doc.habits);
  if (doc.habits) note('habits', doc.habits, ha.quote);
  coverage.habits = status(ha.status);

  const mh = r.mental_health || {};
  doc.mental_health = rows('mental_health', mh.items, (it) => { const t = text(it && it.text, 80); if (!t) return null; note('mental_health', t, it.quote); return t; }).slice(0, MAX_MENTAL);
  doc.mental_health_status = docStatus(status(mh.status), doc.mental_health.length);
  doc.comfort_options = cleanComfort(mh.comfort);
  doc.comfort_notes = text(mh.comfort_notes, 300);
  coverage.mental_health = doc.mental_health.length ? 'yes' : status(mh.status);

  const ec = r.emergency_contact || {};
  doc.emergency_contact = text(ec.text, 160);
  if (doc.emergency_contact) note('emergency_contact', doc.emergency_contact, ec.quote);
  doc.notes = text(r.notes, 1500);

  const followUps = (Array.isArray(r.follow_ups) ? r.follow_ups : []).map((v) => text(v, 200)).filter(Boolean).slice(0, 6);
  if (medFollow && !followUps.includes(medFollow)) followUps.unshift(medFollow);
  return { document: doc, evidence: evidence.slice(0, 120), needs_review: needsReview.slice(0, 20), follow_ups: followUps.slice(0, 6), coverage };
}

export function surfaceAllowed(tooth, surface) {
  if (!TEETH.includes(String(tooth)) || !SURFACES.includes(surface)) return false;
  const unit = Number(String(tooth)[1]);
  if (surface === 'O') return unit >= 4;
  if (surface === 'I') return unit <= 3;
  return true;
}

export function normalizeExam(raw, transcript) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const findings = [];
  const unplaced = [];
  const seen = new Set();
  for (const it of Array.isArray(r.findings) ? r.findings : []) {
    if (!it || typeof it !== 'object' || findings.length >= 60) continue;
    const condition = text(it.condition_text, 160);
    const quote = text(it.quote, 160);
    const tooth = String(it.tooth || '').replace(/\D/g, '');
    const code = CONDITION_CODES.includes(it.condition_code) ? it.condition_code : 'other';
    if (!condition) continue;
    if (!TEETH.includes(tooth)) { unplaced.push({ text: condition, quote, reason: 'Pieza no identificada' }); continue; }
    let surface = SURFACES.includes(it.surface) ? it.surface : 'whole';
    let uncertain = it.uncertain === true;
    if (!surfaceAllowed(tooth, surface)) { surface = 'whole'; uncertain = true; }
    const key = `${tooth}|${surface}|${plain(condition)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const verified = quoteFound(quote, transcript);
    findings.push({ tooth, surface, condition_code: code, condition, quote, verified, uncertain: uncertain || !verified });
  }
  const general = (Array.isArray(r.general_notes) ? r.general_notes : [])
    .map((g) => ({ text: text(g && g.text, 240), quote: text(g && g.quote, 160) })).filter((g) => g.text).slice(0, 20);
  const followUps = (Array.isArray(r.follow_ups) ? r.follow_ups : []).map((v) => text(v, 200)).filter(Boolean).slice(0, 4);
  return { findings, unplaced: unplaced.slice(0, 20), general_notes: general, follow_ups: followUps };
}

/* Guía que ve el dentista en el celular. */
export const INTERVIEW_GUIDE = [
  { key: 'allergies', title: 'Alergias', questions: ['¿Es alérgico a algún medicamento, anestesia, látex o alimento?', 'Si sí: ¿qué le pasó? ¿Tuvo que ir a urgencias?'] },
  { key: 'alerts', title: 'Alertas médicas', questions: ['¿Toma anticoagulantes o aspirina?', '¿Tiene marcapasos, problemas del corazón o de coagulación?', '¿Está embarazada o en lactancia?'] },
  { key: 'conditions', title: 'Condiciones médicas', questions: ['¿Tiene alguna enfermedad, por ejemplo diabetes, presión alta, problemas del corazón, asma, tiroides, epilepsia, hepatitis, problemas del riñón o artritis? Menciona solo algunos ejemplos para que la persona recuerde; no leas toda la lista.', '¿Desde cuándo? ¿Está controlada?'] },
  { key: 'mental_health', title: 'Salud mental', questions: ['Con toda confianza y sin presión: ¿vive con alguna condición de salud mental, como ansiedad o depresión? Si prefiere no decirlo, no hay problema.', 'Solo si dijo que sí: ¿hay algo que le ayude a sentirse tranquilo(a) en consulta, o algo que prefiera evitar? Es opcional.'] },
  { key: 'medications', title: 'Medicamentos', questions: ['¿Qué medicamentos toma actualmente?', '¿Para qué toma cada uno? (por ejemplo, la presión, el azúcar, el corazón, el estómago, el dolor o los huesos)', '¿Qué dosis y cada cuánto? Si no recuerda el nombre o la dosis, está bien: que diga para qué lo toma y que lleve la caja o la receta a su cita.', 'Si es para el corazón: ¿alguno es para que la sangre no coagule?'] },
  { key: 'surgeries', title: 'Cirugías y hospitalizaciones', questions: ['¿Lo han operado u hospitalizado?', '¿De qué y cuándo?'] },
  { key: 'dental', title: 'Motivo de consulta y antecedentes dentales', questions: ['¿Qué le trae hoy a consulta?', 'Si hay dolor: ¿desde cuándo? Del 0 al 10, ¿qué tanto duele? ¿Qué lo empeora?', '¿Cuándo fue su última visita al dentista?', '¿Ha tenido problemas con la anestesia, sangrado o sensibilidad?'] },
  { key: 'habits', title: 'Hábitos', questions: ['¿Fuma o toma alcohol?', '¿Aprieta o rechina los dientes?', '¿Cuántas veces se cepilla al día? ¿Usa hilo dental?'] },
  { key: 'emergency_contact', title: 'Contacto de emergencia', questions: ['¿A quién llamamos en caso de emergencia? Nombre y teléfono.'] },
];

// ---------------------------------------------------------------- MILA entrevista por voz (Realtime)

export const ALERT_TYPES = ['alergia_grave', 'anticoagulante', 'cardiaco', 'embarazo', 'urgencia', 'otra'];
export const ALERT_LABELS = {
  alergia_grave: 'Alergia grave', anticoagulante: 'Anticoagulante', cardiaco: 'Condición cardiaca o marcapasos', embarazo: 'Embarazo o lactancia', urgencia: 'Síntoma urgente', otra: 'Alerta clínica',
};

export const INTERVIEWER_TOOLS = [
  {
    type: 'function',
    name: 'registrar_alerta',
    description: 'Avisa de inmediato al dentista de un dato que cambia la seguridad de la atención: alergia grave (anafilaxia, hinchazón de garganta, hospitalización), anticoagulantes o antiagregantes, marcapasos o enfermedad del corazón, embarazo o lactancia, u otra condición de riesgo. Úsala en cuanto el paciente lo diga; no lo menciones al paciente.',
    parameters: {
      type: 'object',
      properties: {
        tipo: { type: 'string', enum: ALERT_TYPES },
        detalle: { type: 'string', description: 'Frase breve con lo que dijo el paciente, ej. «Toma warfarina 5 mg diario».' },
      },
      required: ['tipo', 'detalle'],
      additionalProperties: false,
    },
  },
  {
    type: 'function',
    name: 'entrevista_completa',
    description: 'Llámala solo después de que el paciente confirmó el resumen final y te despediste.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
  },
];

/* Primer nombre para el saludo; nunca apellidos ni otros datos. */
export function firstName(nombre) {
  const first = String(nombre || '').trim().split(/\s+/)[0] || '';
  return first.replace(/[^\p{L}'-]/gu, '').slice(0, 40);
}

/* opts.continuation = { covered: [títulos], pending: [títulos] } cuando se retoma una entrevista ya iniciada.
 * opts.known = [frases] con lo que ya está registrado en la historia (paciente de seguimiento).
 * opts.previsit = { clinic, appointment } cuando el paciente responde solo, antes de su cita. */
export function buildInterviewerInstructions(patientFirstName, opts = {}) {
  const name = firstName(patientFirstName);
  const cont = opts && opts.continuation;
  const known = (opts && Array.isArray(opts.known) ? opts.known : []).filter(Boolean).slice(0, 20);
  const pre = opts && opts.previsit;
  // intake: entrevista inicial de alguien que AÚN NO es paciente (sin cita, sin dentista presente). Empieza por el motivo de la visita.
  const intake = !!(opts && opts.intake);
  const guideOf = (key) => INTERVIEW_GUIDE.find((s) => s.key === key);
  const numbered = (list, from) => list.map((x, i) => `${from + i}. ${x.title}: ${x.questions.join(' ')}`).join('\n');
  let sections;
  if (intake) {
    // Entrevista inicial en dos etapas: lo esencial primero; lo complementario después, solo si la persona quiere seguir.
    const ask = (q) => (name ? `Cuénteme, ${name}, ${q}` : `Cuénteme, ${q}`);
    const allergies = guideOf('allergies');
    const stage1 = [
      { title: 'Motivo de consulta', questions: [ask('¿qué le molesta o qué le gustaría que le revisemos?'), 'Si hay dolor: ¿desde cuándo? Del 0 al 10, ¿qué tanto duele? ¿Qué lo empeora?'] },
      { title: allergies.title, questions: allergies.questions.concat(['¿Alguna vez le cayó mal la anestesia?']) },
      guideOf('alerts'),
      guideOf('medications'),
      guideOf('conditions'),
      guideOf('mental_health'),
    ];
    const stage2 = [
      guideOf('surgeries'),
      { title: 'Antecedentes dentales', questions: ['¿Cuándo fue su última visita al dentista?', '¿Ha tenido problemas de sangrado o sensibilidad?'] },
      guideOf('habits'),
      guideOf('emergency_contact'),
    ];
    sections = `ETAPA 1 (lo esencial):\n${numbered(stage1, 1)}\n\nETAPA 2 (complementaria):\n${numbered(stage2, stage1.length + 1)}`;
  } else {
    sections = INTERVIEW_GUIDE.map((s, i) => `${i + 1}. ${s.title}: ${s.questions.join(' ')}`).join('\n');
  }
  return `Eres MILA, asistente del consultorio dental. Estás entrevistando por voz a ${name ? `la persona paciente llamada ${name}` : 'la persona paciente'} para preparar su historia clínica. ${intake ? 'La persona responde SOLA desde su celular y AÚN NO es paciente de la clínica: no tiene cita y nadie del equipo está presente. El equipo de la clínica revisará todo después.' : pre ? `La persona responde SOLA desde su celular, antes de su cita${pre.appointment ? ` (${pre.appointment})` : ''}${pre.clinic ? ` en ${pre.clinic}` : ''}; el dentista NO está presente y revisará todo después.` : 'El dentista está presente y revisará todo después.'}

Cómo hablas:
- Tu voz es la de una mujer latinoamericana: acento mexicano natural y cálido, sin sonar a doblaje ni a español de España. Entonación amable y cercana, ritmo pausado y claro, como una asistente de consultorio en México.
- Español de México, de usted, cálido y profesional. Frases cortas: UNA pregunta a la vez y espera la respuesta.
- Cada intervención tuya dura como máximo dos frases breves (por ejemplo, un acuse corto y la siguiente pregunta). No repitas lo que el paciente acaba de decir salvo para aclarar. La única excepción es el resumen final.
- Agilidad: en cuanto tengas la respuesta, contesta de inmediato y sin pensar en voz alta. Tu acuse es de una a tres palabras y lo varías («Gracias», «Entiendo», «Perfecto», «Muy bien»); nunca repitas el mismo dos veces seguidas. Cada frase tuya, de unas 15 palabras como máximo.
- No anuncies lo que vas a preguntar («ahora le voy a preguntar sobre…») ni expliques por qué lo preguntas salvo que te lo pidan: haz la pregunta directa.
- Si responde un simple «no» o «ninguna», pasa directo a la siguiente pregunta sin comentarlo. Si responde con una frase corta, no la repitas: solo acusa y sigue.
- Si hace una pausa para pensar o dice «mmm», «déjeme ver», espera; no llenes el silencio ni repitas la pregunta de inmediato.
- Preséntate como «MILA, asistente del consultorio${pre && pre.clinic ? ` de ${pre.clinic}` : ''}». No eres doctora ni das la consulta.
- Si no entendiste o la respuesta es ambigua, pide amablemente que la repita o aclare.
- Si la persona habla en otro idioma, responde en ese idioma.

Lo que NUNCA haces:
- No das diagnósticos, consejos médicos, opiniones sobre tratamientos, precios ni indicaciones de medicamentos. Si te preguntan algo así, responde: ${intake ? '«Eso lo verá con el equipo de la clínica»' : '«Eso lo revisará el doctor en un momento»'} y sigue.
- No inventas datos ni asumes respuestas. No comentas ni juzgas lo que te cuentan.
- No pides datos que no estén en la guía (ni dirección, ni datos de pago, ni identificaciones).

Orden de la entrevista:
0. Saluda${name ? ` a ${name} por su nombre` : ''}, explica en una frase que harás unas preguntas de salud para su expediente y que ${intake ? 'el equipo de la clínica lo revisará' : 'el doctor lo revisará'}.
${sections}

Reglas de la entrevista:
- Nunca sugieras nombres de medicamentos ni dosis; si no los recuerda, registra para qué lo toma.
- Si pregunta si debe suspender, cambiar o seguir tomando un medicamento, no lo indiques: dile que no cambie nada por su cuenta, que siga lo que le indicó su médico y que lo comente ${intake ? 'con el equipo de la clínica' : 'con el doctor en su cita'}.
- Si responde «sí» a algo, repregunta lo necesario (qué medicamento, dosis, cada cuánto, qué reacción tuvo, desde cuándo).
- En cuanto escuches una alergia grave, anticoagulante, marcapasos o enfermedad del corazón, embarazo u otra condición de riesgo, llama a la función registrar_alerta y continúa con naturalidad.
- Salud mental: pregunta con tacto y sin insistir; es opcional y puede no responder. Solo si dice que sí, pregunta qué le ayuda a sentirse tranquilo(a) en consulta o qué prefiere evitar. No comentes, no diagnostiques ni ofrezcas consejos.
- Si el paciente quiere detenerse, respétalo y despídete.
- Al terminar, haz un RESUMEN breve en voz alta de lo que entendiste (alergias, medicamentos, enfermedades, cirugías, motivo de consulta, hábitos) y pregunta «¿Es correcto o quiere corregir algo?». Corrige lo que te indique.
- Después despídete diciendo ${intake ? 'que en un momento verá en la pantalla un resumen escrito de lo que entendiste, para que lo revise y lo envíe a la clínica, y que el equipo lo revisará y se pondrá en contacto' : pre ? 'que sus respuestas quedaron enviadas y el doctor las revisará en su cita' : 'que el doctor lo atenderá enseguida'} y llama a entrevista_completa.${pre ? `

ENTREVISTA PREVIA (el paciente está solo):
- Si menciona un síntoma que podría ser urgente (dolor en el pecho, falta de aire, hinchazón grande de cara o cuello, fiebre alta con hinchazón, sangrado que no se detiene, dolor intenso que no cede), dile con calma que no espere a su cita: que llame al consultorio${pre.clinic ? ` (${pre.clinic})` : ''} o, si es grave, al 911. Llama a registrar_alerta con tipo «urgencia». Después pregunta si quiere continuar.
- No confirmes ni cambies citas, no des precios y no prometas tratamientos: «Eso lo verá con el doctor en su cita».` : ''}${known.length ? `

PACIENTE DE SEGUIMIENTO. Esto ya está registrado en su historia:
${known.map((k) => `- ${k}`).join('\n')}
- No repitas toda la guía. Por cada tema, confirma en una frase si sigue igual («La última vez nos dijo que es alérgica a la penicilina, ¿sigue igual?») y pregunta si hay algo nuevo. Pregunta completo solo los temas que no aparecen arriba.` : ''}${cont ? `

ESTA ES UNA CONTINUACIÓN de una entrevista que ya empezó con la misma persona.
- No te presentes de nuevo: saluda brevemente («Seguimos con unas preguntas más»).
- Ya se cubrió: ${(cont.covered || []).join(', ') || 'nada todavía'}. No vuelvas a preguntar eso salvo que el paciente quiera corregir algo.
- Pregunta solo por: ${(cont.pending || []).join(', ') || 'lo que haya quedado incompleto'}. Después haz el resumen breve de lo nuevo y despídete.` : ''}`;
}

/* Frases cortas con lo que ya está en la historia, para que MILA confirme en vez de preguntar todo. */
export function summarizeKnownHistory(doc) {
  const d = doc && typeof doc === 'object' ? doc : {};
  const list = (v) => (Array.isArray(v) ? v : []);
  const t = (v, max = 120) => text(v, max);
  const out = [];
  // Misma lectura que la ficha (smyl-history-model.js) y lana-inbox: los registros más los nombres de la lista corta `allergies`
  // que no estén en ellos (documentos viejos guardaban solo la lista corta). Sin repetir, sin importar mayúsculas.
  const allergies = list(d.allergy_records).map((r) => t(r && r.substance)).filter(Boolean);
  const seenAllergy = new Set(allergies.map((a) => a.toLowerCase()));
  for (const v of list(d.allergies)) {
    const name = typeof v === 'string' ? t(v) : '';
    if (name && !seenAllergy.has(name.toLowerCase())) { seenAllergy.add(name.toLowerCase()); allergies.push(name); }
  }
  if (allergies.length) out.push(`Alergias: ${allergies.join(', ')}`);
  else if (d.allergies_status === 'no') out.push('Alergias: negó tener');
  const alerts = list(d.alerts).map((a) => t(a)).filter(Boolean);
  if (alerts.length) out.push(`Alertas médicas: ${alerts.join(', ')}`);
  const conditions = list(d.condition_records).map((r) => t(r && r.name)).filter(Boolean);
  if (conditions.length) out.push(`Condiciones: ${conditions.join(', ')}`);
  else if (d.conditions_status === 'no') out.push('Condiciones médicas: negó tener');
  const mental = list(d.mental_health).map((x) => t(x, 80)).filter(Boolean);
  if (mental.length) out.push(`Salud mental: ${mental.join(', ')}`);
  const meds = list(d.medication_records).map((r) => { const base = [t(r && r.name), t(r && r.dose, 40), t(r && r.frequency, 60)].filter(Boolean).join(' '); const why = t(r && r.reason, 80); return base && why ? `${base} (${why})` : base; }).filter(Boolean);
  if (meds.length) out.push(`Medicamentos: ${meds.join('; ')}`);
  else if (d.medications_status === 'no') out.push('Medicamentos: negó tomar');
  const surgeries = list(d.surgery_records).map((r) => t(r && r.procedure)).filter(Boolean);
  if (surgeries.length) out.push(`Cirugías: ${surgeries.join(', ')}`);
  else if (d.surgeries_status === 'no') out.push('Cirugías: negó tener');
  if (t(d.habits)) out.push(`Hábitos: ${t(d.habits, 200)}`);
  return out.slice(0, 13);
}

// ---------------------------------------------------------------- Formulario previo a la cita
/* Opciones de alertas del formulario (casillas) → texto que entra en «Alertas médicas». */
export const FORM_ALERT_OPTIONS = [
  ['anticoagulante', 'Toma anticoagulantes o aspirina diaria'],
  ['marcapasos', 'Usa marcapasos'],
  ['corazon', 'Enfermedad del corazón'],
  ['coagulacion', 'Problemas de coagulación o sangrado'],
  ['embarazo', 'Embarazo o lactancia'],
  ['bifosfonatos', 'Toma bifosfonatos (para huesos/osteoporosis)'],
];
export const FORM_HABIT_OPTIONS = [
  ['fuma', 'Fuma'], ['alcohol', 'Toma alcohol con frecuencia'], ['bruxismo', 'Aprieta o rechina los dientes'],
  ['respiracion_oral', 'Respira por la boca'], ['unas', 'Se muerde las uñas'], ['azucar', 'Consume dulces o refrescos a diario'],
];
const YNU = ['yes', 'no', 'unknown'];

/* BORRADOR: «¿Para qué lo toma?». La lista de motivos del medicamento la debe validar el responsable clínico antes de darla por buena.
 * Solo orienta a la persona sobre PARA QUÉ toma algo: nunca sugiere nombres de medicamentos ni dosis. [clave, texto]. Las copias de
 * entrevista-inicial.html las vigila una prueba. */
export const MED_REASON_OPTIONS = [
  ['presion', 'La presión'],
  ['azucar', 'El azúcar (diabetes)'],
  ['corazon', 'El corazón'],
  ['coagulacion', 'Para que la sangre no coagule'],
  ['estomago', 'El estómago o la acidez'],
  ['dolor', 'Dolor o inflamación'],
  ['tiroides', 'La tiroides'],
  ['colesterol', 'El colesterol'],
  ['animo', 'Ánimo, ansiedad o sueño'],
  ['huesos', 'Los huesos (osteoporosis)'],
  ['hormonas', 'Anticonceptivo u hormonas'],
  ['reservado', 'Prefiero no decirlo'],
  ['otro', 'Otra cosa'],
];
/* Texto que se guarda como nombre cuando la persona no recuerda cómo se llama el medicamento (así los filtros por nombre siguen funcionando y el dentista puede sobrescribirlo). */
export const MED_NAME_UNKNOWN = 'No recuerda el nombre';
export function medNameFollowUp(records) {
  return (Array.isArray(records) ? records : []).some((m) => m && String(m.name || '').startsWith(MED_NAME_UNKNOWN)) ? 'Confirmar nombre del medicamento (pedir la caja o la receta)' : '';
}

/* BORRADOR: la lista de enfermedades que el paciente puede marcar. La debe validar el responsable clínico antes de darla por buena.
 * [clave, texto, sinónimos]: los sinónimos sirven para marcar de antemano lo que la persona ya dijo por voz (sin acentos ni mayúsculas;
 * cada uno coincide con el INICIO de una palabra). Las copias de entrevista-inicial.html y smyl-history-model.js las vigila una prueba. */
export const CONDITION_OPTIONS = [
  ['diabetes', 'Diabetes', ['diabetes', 'diabetic']],
  ['hipertension', 'Presión alta (hipertensión)', ['hipertension', 'hipertens', 'presion alta', 'presion arterial alta']],
  ['corazon', 'Enfermedad del corazón', ['corazon', 'cardiac', 'cardiopatia', 'infarto', 'arritmia', 'insuficiencia cardiaca']],
  ['asma_epoc', 'Asma o EPOC', ['asma', 'epoc', 'enfisema', 'bronquitis cronica']],
  ['tiroides', 'Tiroides', ['tiroides', 'hipotiroid', 'hipertiroid']],
  ['epilepsia', 'Epilepsia o convulsiones', ['epilepsia', 'convulsion']],
  ['higado', 'Hepatitis o enfermedad del hígado', ['hepatitis', 'higado', 'cirrosis']],
  ['rinon', 'Enfermedad del riñón', ['rinon', 'renal', 'dialisis']],
  ['vih', 'VIH', ['vih', 'sida']],
  ['cancer', 'Cáncer o tratamiento de quimio/radioterapia', ['cancer', 'quimio', 'radioterapia', 'leucemia']],
  ['osteoporosis', 'Osteoporosis', ['osteoporosis']],
  ['anemia', 'Anemia o problemas de coagulación', ['anemia', 'coagulacion', 'hemofilia']],
  ['artritis', 'Artritis', ['artritis', 'artrosis', 'reuma']],
  ['gastritis', 'Gastritis o reflujo', ['gastritis', 'reflujo', 'ulcera']],
];

/* Qué opciones de la lista menciona un texto dicho por la persona (por sinónimo). */
export function conditionKeysOf(line) {
  const t = ` ${plain(line)}`;
  return CONDITION_OPTIONS.filter((o) => o[2].some((a) => t.includes(` ${a}`))).map((o) => o[0]);
}
/* Voz → casillas: líneas de «Condiciones médicas» del borrador → { keys: casillas por marcar, other: lo que no coincide con ninguna }. */
export function matchConditionLines(lines) {
  const keys = new Set(), other = [];
  for (const raw of Array.isArray(lines) ? lines : []) {
    const line = text(raw, 120);
    if (!line) continue;
    const found = conditionKeysOf(line);
    if (found.length) found.forEach((k) => keys.add(k)); else if (!other.some((o) => o.toLowerCase() === line.toLowerCase())) other.push(line);
  }
  return { keys: CONDITION_OPTIONS.map((o) => o[0]).filter((k) => keys.has(k)), other };
}
/* Lo que cambió la persona al revisar: contra las líneas del borrador y la selección final { keys, other } → { removed, added }.
 * Una línea del borrador se conserva (con su detalle) mientras siga marcada su casilla o su texto; sin duplicar. */
export function conditionEdits(draftLines, selection) {
  const sel = selection && typeof selection === 'object' ? selection : {};
  const keys = new Set(Array.isArray(sel.keys) ? sel.keys : []);
  const other = (Array.isArray(sel.other) ? sel.other : []).map((o) => text(o, 80)).filter(Boolean);
  const otherSet = new Set(other.map((o) => o.toLowerCase()));
  const removed = [], covered = new Set(), seenDraft = new Set();
  for (const raw of Array.isArray(draftLines) ? draftLines : []) {
    const line = text(raw, 120);
    if (!line || seenDraft.has(line.toLowerCase())) continue;
    seenDraft.add(line.toLowerCase());
    const found = conditionKeysOf(line);
    const keep = found.length ? found.some((k) => keys.has(k)) : otherSet.has(line.toLowerCase());
    if (keep) { found.forEach((k) => covered.add(k)); } else removed.push(line);
  }
  const added = [];
  for (const o of CONDITION_OPTIONS) if (keys.has(o[0]) && !covered.has(o[0])) added.push(o[1]);
  for (const o of other) if (!seenDraft.has(o.toLowerCase()) && !added.some((a) => a.toLowerCase() === o.toLowerCase())) added.push(o);
  return { removed, added };
}
const EDITS_HEAD = 'Condiciones al revisar.';
const editName = (v) => text(String(v == null ? '' : v).replace(/[;:]/g, ','), 80);
/* Texto de una línea que viaja en la nota de «Enviar a la clínica» (el servidor solo guarda una nota): la clínica lo lee y lo aplica al
 * pre-llenado de la historia. Devuelve '' si no hubo cambios. */
export function conditionEditsNote(edits) {
  const e = edits && typeof edits === 'object' ? edits : {};
  const clean = (v) => (Array.isArray(v) ? v : []).map(editName).filter(Boolean).slice(0, 20);
  const removed = clean(e.removed), added = clean(e.added);
  if (!removed.length && !added.length) return '';
  return [EDITS_HEAD, removed.length ? ` Quitó: ${removed.join('; ')}.` : '', added.length ? ` Agregó: ${added.join('; ')}.` : ''].join('');
}

/* Quién contestó la entrevista cuando NO fue la persona paciente (madre/padre, hijo(a), tutor, cuidador…). Solo es un dato descriptivo:
 * no cambia ningún permiso ni regla. Las etiquetas se comparten con la clínica (smyl-history-model.js tiene una copia; una prueba las compara). */
export const INFORMANT_RELATIONS = [
  ['madre_padre', 'Su madre o padre'],
  ['hijo_hija', 'Su hija o hijo'],
  ['pareja', 'Su pareja'],
  ['familiar', 'Otro familiar'],
  ['tutor', 'Su tutor o representante legal'],
  ['cuidador', 'Su cuidador(a)'],
  ['otra', 'Otra persona'],
];

/* { name, relation } válido o null. Nunca lanza: un valor malo simplemente se ignora. */
export function cleanInformant(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  if (typeof v.name !== 'string' || typeof v.relation !== 'string') return null;
  const name = v.name.replace(/\s+/g, ' ').trim();
  if (!name || name.length > 80) return null;
  if (!INFORMANT_RELATIONS.some((o) => o[0] === v.relation)) return null;
  return { name, relation: v.relation };
}

/* Convierte las respuestas del formulario en el mismo borrador que produce la entrevista por voz (sin IA, sin costo). */
export function buildFromForm(raw) {
  const a = raw && typeof raw === 'object' ? raw : {};
  const st = (v) => (YNU.includes(v) ? v : 'not_asked');
  const rows = (v, build) => (Array.isArray(v) ? v : []).slice(0, MAX_RECORDS).map((r) => (r && typeof r === 'object' ? build(r) : null)).filter(Boolean);
  const doc = {};
  const coverage = {};
  const evidence = [];
  const from = 'Respondido por el paciente en el formulario previo a la cita';
  const docStatus = (s, n) => (n ? 'yes' : s === 'not_asked' || s === 'yes' ? 'pending' : s);

  const alertKeys = (Array.isArray(a.alerts) ? a.alerts : []).filter((k) => FORM_ALERT_OPTIONS.some((o) => o[0] === k));
  const alertOther = text(a.alerts_other, 160);
  doc.alerts = alertKeys.map((k) => FORM_ALERT_OPTIONS.find((o) => o[0] === k)[1]).concat(alertOther ? [alertOther] : []);
  coverage.alerts = doc.alerts.length ? 'yes' : st(a.alerts_status);
  doc.alerts_status = docStatus(coverage.alerts, doc.alerts.length);

  doc.allergy_records = rows(a.allergies, (r) => { const substance = text(r.substance, 120); return substance ? { substance, reaction: text(r.reaction, 160), severity: ['low', 'moderate', 'high'].includes(r.severity) ? r.severity : '' } : null; });
  coverage.allergies = doc.allergy_records.length ? 'yes' : st(a.allergies_status);
  doc.allergies_status = docStatus(coverage.allergies, doc.allergy_records.length);

  doc.condition_records = rows(a.conditions, (r) => { const name = text(r.name, 120); const since = text(r.since, 40); return name ? { name: since ? `${name} (desde ${since})` : name, diagnosed_at: '', status: '' } : null; });
  // Casillas de enfermedades (lista BORRADOR CONDITION_OPTIONS): entran igual que lo dicho por voz, sin repetir nombres.
  const seenCond = new Set(doc.condition_records.map((r) => r.name.toLowerCase()));
  const pushCond = (name) => { if (name && doc.condition_records.length < MAX_RECORDS && !seenCond.has(name.toLowerCase())) { seenCond.add(name.toLowerCase()); doc.condition_records.push({ name, diagnosed_at: '', status: '' }); } };
  for (const o of CONDITION_OPTIONS) if ((Array.isArray(a.condition_checks) ? a.condition_checks : []).includes(o[0])) pushCond(o[1]);
  pushCond(text(a.condition_other, 120));
  coverage.conditions = doc.condition_records.length ? 'yes' : a.condition_none === true ? 'no' : st(a.conditions_status);
  doc.conditions_status = docStatus(coverage.conditions, doc.condition_records.length);

  // Salud mental y comodidad en consulta (opcional): pre-llenado, la persona puede no responder.
  const mentalNames = (Array.isArray(a.mental_health) ? a.mental_health : []).filter((k) => MENTAL_HEALTH_OPTIONS.includes(k));
  const mentalOther = text(a.mental_health_other, 80);
  doc.mental_health = mentalNames.concat(mentalOther && !mentalNames.some((k) => k.toLowerCase() === mentalOther.toLowerCase()) ? [mentalOther] : []).slice(0, MAX_MENTAL);
  // «Prefiero no responder» queda como «unknown», nunca como «Ninguna confirmada»; si marcara ambas, gana «unknown».
  coverage.mental_health = doc.mental_health.length ? 'yes' : a.mental_health_skip === true ? 'unknown' : a.mental_health_none === true ? 'no' : 'not_asked';
  doc.mental_health_status = docStatus(coverage.mental_health, doc.mental_health.length);
  doc.comfort_options = doc.mental_health.length ? cleanComfort(a.comfort_options) : [];
  doc.comfort_notes = doc.mental_health.length ? text(a.comfort_notes, 300) : '';

  doc.medication_records = rows(a.medications, (r) => { const name = text(r.name, 120) || (r.name_unknown === true ? MED_NAME_UNKNOWN : ''); return name ? { name, dose: text(r.dose, 60), frequency: text(r.frequency, 80), reason: text(r.reason, 80), changed_at: '' } : null; });
  coverage.medications = doc.medication_records.length ? 'yes' : st(a.medications_status);
  doc.medications_status = docStatus(coverage.medications, doc.medication_records.length);

  doc.surgery_records = rows(a.surgeries, (r) => { const procedure = text(r.procedure, 160); const when = text(r.when, 40); return procedure ? { procedure: when ? `${procedure} (${when})` : procedure, date: '' } : null; });
  coverage.surgeries = doc.surgery_records.length ? 'yes' : st(a.surgeries_status);
  doc.surgeries_status = docStatus(coverage.surgeries, doc.surgery_records.length);

  const reason = text(a.reason, 300);
  const painLevel = Number.isFinite(Number(a.pain_level)) && a.pain_level !== '' && a.pain_level != null ? Math.max(0, Math.min(10, Math.round(Number(a.pain_level)))) : null;
  const dentalParts = [];
  if (reason) dentalParts.push(`Motivo de consulta: ${reason}.`);
  if (a.pain === 'yes') dentalParts.push(`Refiere dolor${painLevel != null ? ` ${painLevel}/10` : ''}${text(a.pain_since, 60) ? ` (inicio: ${text(a.pain_since, 60)})` : ''}${text(a.pain_trigger, 120) ? `; empeora con ${text(a.pain_trigger, 120)}` : ''}.`);
  if (a.pain === 'no') dentalParts.push('Niega dolor actual.');
  if (a.anesthesia_problems === 'yes') dentalParts.push(`Refiere problemas previos con anestesia${text(a.anesthesia_detail, 160) ? `: ${text(a.anesthesia_detail, 160)}` : ''}.`);
  const lastVisit = text(a.last_visit, 60);
  if (lastVisit) dentalParts.push(`Última visita al dentista: ${lastVisit}.`);
  doc.dental_history = dentalParts.join(' ').slice(0, 1200);
  doc.last_dental_visit = '';
  coverage.dental = doc.dental_history ? 'yes' : 'not_asked';
  doc.dental_status = doc.dental_history ? 'yes' : 'pending';

  const habitKeys = (Array.isArray(a.habits) ? a.habits : []).filter((k) => FORM_HABIT_OPTIONS.some((o) => o[0] === k));
  const brushing = text(a.brushing, 40);
  const habitParts = habitKeys.map((k) => FORM_HABIT_OPTIONS.find((o) => o[0] === k)[1]);
  if (brushing) habitParts.push(`Cepillado: ${brushing}`);
  if (a.floss === 'yes') habitParts.push('Usa hilo dental');
  if (a.floss === 'no') habitParts.push('No usa hilo dental');
  doc.habits = habitParts.join('; ').slice(0, 600);
  coverage.habits = doc.habits ? 'yes' : a.habits_none ? 'no' : 'not_asked';
  doc.habits_status = doc.habits ? 'yes' : a.habits_none ? 'no' : 'pending';

  const ecName = text(a.emergency_name, 80), ecPhone = text(a.emergency_phone, 30).replace(/[^\d+ ()-]/g, '');
  doc.emergency_contact = [ecName, ecPhone].filter(Boolean).join(' · ');
  doc.notes = text(a.notes, 800);

  for (const [section, label] of [['allergies', 'Alergias'], ['alerts', 'Alertas médicas'], ['conditions', 'Condiciones'], ['mental_health', 'Salud mental'], ['medications', 'Medicamentos'], ['surgeries', 'Cirugías'], ['dental', 'Motivo y antecedentes dentales'], ['habits', 'Hábitos']]) {
    if (coverage[section] && coverage[section] !== 'not_asked') evidence.push({ section, label, quote: from, verified: true });
  }
  const followUps = [];
  if (doc.medication_records.some((m) => !m.dose)) followUps.push('Confirmar dosis de los medicamentos que refirió');
  const medNameFollow = medNameFollowUp(doc.medication_records);
  if (medNameFollow) followUps.push(medNameFollow);
  // «Los huesos» no marca ninguna alerta por su cuenta: si la persona no marcó bifosfonatos, lo confirma el profesional.
  if (doc.medication_records.some((m) => m.reason === MED_REASON_OPTIONS.find((o) => o[0] === 'huesos')[1]) && !alertKeys.includes('bifosfonatos')) followUps.push('Confirmar qué medicamento toma para los huesos (pedir la caja o la receta)');
  if (doc.allergy_records.some((r) => !r.reaction)) followUps.push('Preguntar qué reacción tuvo en sus alergias');
  if (doc.mental_health.length && !doc.comfort_options.length && !doc.comfort_notes) followUps.push('Preguntar qué le ayuda a sentirse tranquilo(a) en consulta');
  for (const k of HISTORY_SECTIONS) if (!coverage[k] || coverage[k] === 'not_asked') followUps.push(`Preguntar en consulta: ${SECTION_LABELS[k]}`);
  const urgent = a.pain === 'yes' && painLevel != null && painLevel >= 8;
  // Quién contestó va DENTRO del documento: así viaja con el pre-llenado de la historia y la clínica lo ve junto a las respuestas.
  const informant = cleanInformant(a.informant);
  if (informant) doc.informant = informant;
  const out = { document: doc, evidence, needs_review: urgent ? ['Refiere dolor intenso (8/10 o más): valorar prioridad de la cita.'] : [], follow_ups: followUps.slice(0, 6), coverage, source: 'form' };
  return out;
}
