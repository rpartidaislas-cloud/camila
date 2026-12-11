// Salud mental, lista de enfermedades (borrador por validar) y «qué le ayuda en consulta»: contrato, modelo de la historia y página del paciente.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import * as C from '../supabase/functions/_shared/mila-interview-contract.mjs';
import { reviewSections } from '../supabase/functions/_shared/smyl-intake-voice.mjs';

const require = createRequire(import.meta.url);
const H = require('../smyl-history-model.js');
const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const page = read('entrevista-inicial.html');

/* La página es ES5 en un solo script: se sacan las listas y el bloque COND-MATCH y se corren aparte. */
function pageFns() {
  const lists = /var COND_OPTS=(\[.*?\]\]);\n  var COMFORT_OPTS=(\[.*?\]);\n/s.exec(page);
  const block = page.slice(page.indexOf('/*COND-MATCH-START*/'), page.indexOf('/*COND-MATCH-END*/'));
  const ctx = {};
  vm.runInNewContext(`var COND_OPTS=${lists[1]};var COMFORT_OPTS=${lists[2]};${block};this.COND_OPTS=COND_OPTS;this.COMFORT_OPTS=COMFORT_OPTS;this.matchCondLines=matchCondLines;this.condEdits=condEdits;`, ctx);
  return ctx;
}
const P = pageFns();
const norm = (v) => JSON.parse(JSON.stringify(v));

test('listas únicas: la página y el modelo de la historia copian las del contrato', () => {
  assert.deepEqual(norm(P.COND_OPTS), C.CONDITION_OPTIONS);
  assert.deepEqual(norm(P.COMFORT_OPTS), C.COMFORT_OPTIONS);
  assert.deepEqual(H.COMFORT_OPTIONS, C.COMFORT_OPTIONS);
  assert.deepEqual(H.MENTAL_HEALTH_OPTIONS, C.MENTAL_HEALTH_OPTIONS);
  assert.deepEqual(C.COMFORT_KEYS, ['ruido_blanco', 'explicar', 'pausas', 'senal', 'sin_espera', 'acompanante']);
  assert.equal(C.CONDITION_OPTIONS.length, 14);
  assert.match(read('supabase/functions/_shared/mila-interview-contract.mjs'), /BORRADOR: la lista de enfermedades/);
  assert.match(page, /BORRADOR: lista de enfermedades por validar/);
});

test('formulario → borrador: casillas de enfermedades entran como condition_records, sin duplicar', () => {
  const r = C.buildFromForm({ condition_checks: ['diabetes', 'vih', 'inventada'], condition_other: 'diabetes', conditions: [{ name: 'Hipertensión', since: '2019' }] });
  assert.deepEqual(r.document.condition_records.map((x) => x.name), ['Hipertensión (desde 2019)', 'Diabetes', 'VIH']);
  assert.equal(r.document.conditions_status, 'yes');
  assert.equal(r.coverage.conditions, 'yes');
  assert.equal(C.buildFromForm({ condition_none: true }).document.conditions_status, 'no');
  assert.equal(C.buildFromForm({}).document.conditions_status, 'pending');
});

test('formulario → borrador: salud mental y comodidad (solo claves permitidas y largos acotados)', () => {
  const r = C.buildFromForm({ mental_health: ['Ansiedad', 'Otra'], mental_health_other: 'Trastorno de pánico '.repeat(10), comfort_options: ['pausas', 'ruido_blanco', 'x', 'pausas'], comfort_notes: 'n'.repeat(500) });
  const d = r.document;
  assert.equal(d.mental_health[0], 'Ansiedad'); assert.equal(d.mental_health.length, 2); assert.ok(d.mental_health[1].length <= 80);
  assert.deepEqual(d.comfort_options, ['ruido_blanco', 'pausas'], 'en el orden de la lista, sin repetir ni claves ajenas');
  assert.equal(d.comfort_notes.length, 300);
  assert.equal(d.mental_health_status, 'yes');
  const none = C.buildFromForm({ mental_health_none: true }).document;
  assert.deepEqual([none.mental_health, none.mental_health_status, none.comfort_options, none.comfort_notes], [[], 'no', [], '']);
  // «Prefiero no responder» nunca se registra como «Ninguna confirmada».
  assert.equal(C.buildFromForm({ mental_health_skip: true }).document.mental_health_status, 'unknown');
  assert.equal(C.buildFromForm({ mental_health_skip: true, mental_health_none: true }).document.mental_health_status, 'unknown');
  const blank = C.buildFromForm({ comfort_options: ['pausas'], comfort_notes: 'x' }).document;
  assert.deepEqual([blank.mental_health_status, blank.comfort_options, blank.comfort_notes], ['pending', [], ''], 'sin condición no se guarda comodidad');
  assert.ok(C.buildFromForm({ mental_health: ['Ansiedad'] }).follow_ups.some((f) => /tranquilo/.test(f)));
  assert.ok(C.summarizeKnownHistory(d).some((l) => /^Salud mental: Ansiedad/.test(l)));
});

test('extractor: el esquema estricto y el normalizador aceptan y limpian salud mental', () => {
  const props = C.HISTORY_SCHEMA.properties.mental_health;
  assert.ok(C.HISTORY_SCHEMA.required.includes('mental_health'));
  assert.deepEqual(props.required.sort(), ['comfort', 'comfort_notes', 'items', 'status']);
  assert.deepEqual(props.properties.comfort.items.enum, C.COMFORT_KEYS);
  const t = 'Paciente: Tengo ansiedad y me ayuda que me expliquen todo';
  const out = C.normalizeHistory({ mental_health: { status: 'yes', items: [{ text: 'Ansiedad', quote: 'Tengo ansiedad' }, { text: '', quote: '' }], comfort: ['explicar', 'raro', 'explicar'], comfort_notes: 'z'.repeat(400) } }, t);
  assert.deepEqual(out.document.mental_health, ['Ansiedad']);
  assert.equal(out.document.mental_health_status, 'yes');
  assert.deepEqual(out.document.comfort_options, ['explicar']);
  assert.equal(out.document.comfort_notes.length, 300);
  assert.equal(out.coverage.mental_health, 'yes');
  assert.ok(out.evidence.some((e) => e.section === 'mental_health' && e.verified));
  const none = C.normalizeHistory({}, t);
  assert.deepEqual([none.document.mental_health, none.document.mental_health_status, none.document.comfort_options], [[], 'pending', []]);
  assert.equal(none.coverage.mental_health, 'not_asked');
  assert.equal(C.normalizeHistory({ mental_health: { status: 'no', items: [], comfort: [], comfort_notes: '' } }, t).document.mental_health_status, 'no');
});

test('MILA: pregunta con tacto y sin insistir; enfermedades con ejemplos, no la lista completa', () => {
  const intake = C.buildInterviewerInstructions('Ana', { intake: true });
  assert.match(intake, /Salud mental/);
  assert.match(intake, /sin insistir; es opcional/);
  assert.match(intake, /Solo si dice que sí, pregunta qué le ayuda/);
  assert.match(intake, /diabetes, presión alta, problemas del corazón, asma, tiroides, epilepsia/);
  assert.match(intake, /no leas toda la lista/);
  const i1 = intake.indexOf('ETAPA 2'); assert.ok(intake.indexOf('Salud mental:') < i1, 'la pregunta va en la etapa 1');
  assert.ok(C.INTERVIEW_GUIDE.some((s) => s.key === 'mental_health'));
});

test('revisión por voz: lo dicho sale marcado (con sinónimos) y lo que no coincide va a «Otra»', () => {
  const r = P.matchCondLines(['Hipertensión desde 2019', 'diabetes tipo 2', 'Colesterol alto', 'ASMA', 'hipertension']);
  assert.deepEqual(norm(r), { keys: ['diabetes', 'hipertension', 'asma_epoc'], other: ['Colesterol alto'] });
  assert.deepEqual(norm(P.matchCondLines([])), { keys: [], other: [] });
  for (const line of ['Hipertensión desde 2019', 'cardiopatía', 'Presión arterial alta', 'Epilepsia', 'sida', 'tuvo cáncer de mama', 'artrosis', 'reflujo']) {
    assert.deepEqual(norm(P.matchCondLines([line])), norm(C.matchConditionLines([line])), line);
  }
  assert.deepEqual(C.matchConditionLines(['hipertensión']).keys, ['hipertension']);
  assert.equal(C.conditionKeysOf('visida').length, 0, 'un sinónimo solo coincide con el inicio de una palabra');
});

test('revisión por voz: marcar de más agrega, desmarcar quita, sin duplicar; la página y el contrato dan lo mismo', () => {
  const draft = ['Hipertensión desde 2019', 'Diabetes tipo 2', 'Colesterol alto'];
  const cases = [
    [{ keys: ['diabetes', 'hipertension'], other: ['Colesterol alto'] }, { removed: [], added: [] }],
    [{ keys: ['diabetes', 'hipertension', 'vih', 'asma_epoc'], other: ['Colesterol alto', 'Migraña'] }, { removed: [], added: ['Asma o EPOC', 'VIH', 'Migraña'] }],
    [{ keys: ['diabetes'], other: [] }, { removed: ['Hipertensión desde 2019', 'Colesterol alto'], added: [] }],
    [{ keys: [], other: [] }, { removed: draft, added: [] }],
    [{ keys: ['hipertension'], other: ['colesterol ALTO'] }, { removed: ['Diabetes tipo 2'], added: [] }],
  ];
  for (const [sel, want] of cases) {
    assert.deepEqual(C.conditionEdits(draft, sel), want, JSON.stringify(sel));
    assert.deepEqual(norm(P.condEdits(draft, sel)), want, 'página: ' + JSON.stringify(sel));
  }
  assert.deepEqual(C.conditionEdits([], { keys: ['vih'], other: [] }).added, ['VIH']);
});

test('lo que marcó o quitó al revisar llega al pre-llenado de la clínica y se conserva el detalle de lo que sigue marcado', () => {
  const draft = { condition_records: [{ name: 'Hipertensión desde 2019' }, { name: 'Diabetes tipo 2' }, { name: 'Colesterol alto' }], conditions_status: 'yes' };
  const sel = { keys: ['hipertension', 'vih'], other: [] };
  const note = C.conditionEditsNote(C.conditionEdits(['Hipertensión desde 2019', 'Diabetes tipo 2', 'Colesterol alto'], sel)) + ' Nota: gracias';
  assert.equal(note, 'Condiciones al revisar. Quitó: Diabetes tipo 2; Colesterol alto. Agregó: VIH. Nota: gracias');
  const out = H.applyConditionEdits({ document: draft, patient_correction: note });
  assert.deepEqual(out.document.condition_records.map((r) => r.name), ['Hipertensión desde 2019', 'VIH']);
  assert.deepEqual(draft.condition_records.length, 3, 'no modifica el original');
  assert.equal(out.patient_correction, note, 'la clínica sigue viendo lo que cambió la persona');
  assert.equal(H.applyConditionEdits({ document: draft, patient_correction: 'Soy alérgica' }).document, draft, 'una nota normal no cambia nada');
  assert.equal(H.parseConditionEdits('Condiciones al revisar. Agregó: A; B.').note, '');
  const all = H.applyConditionEdits({ document: draft, patient_correction: C.conditionEditsNote({ removed: ['Hipertensión desde 2019', 'Diabetes tipo 2', 'Colesterol alto'] }) });
  assert.deepEqual(all.document.condition_records, []);
  assert.equal(C.conditionEditsNote({ removed: [], added: [] }), '');
});

test('revisión por voz: el resumen incluye «Salud mental» solo si la persona la mencionó', () => {
  const none = reviewSections({ document: { condition_records: [] }, coverage: {} });
  assert.ok(!none.some((s) => s.title === 'Salud mental'));
  const sec = reviewSections({ document: { mental_health: ['Ansiedad'], comfort_options: ['pausas'], comfort_notes: 'Odia el ruido' }, coverage: { mental_health: 'yes' } }).find((s) => s.title === 'Salud mental');
  assert.deepEqual(sec.lines, ['Ansiedad', 'Le ayuda: pausas durante el tratamiento', 'Nota: Odia el ruido']);
});

test('franja de seguridad: salud mental en rojo con lo que le ayuda; un documento viejo no cambia', () => {
  const old = H.safetyBand({ allergy_records: [{ substance: 'Látex', severity: 'high' }], alerts: ['Marcapasos'] });
  assert.deepEqual([old.mentalText, old.mentalHealth, old.comfort, old.count, old.tone], ['', [], [], 2, 'alert']);
  assert.equal(H.safetyBand({}).tone, 'unknown'); assert.equal(H.safetyBand({ allergies_status: 'no' }).tone, 'clear');
  const b = H.safetyBand({ allergies_status: 'no', mental_health: ['Ansiedad'], comfort_options: ['ruido_blanco', 'sin_espera', 'inventada'] });
  assert.equal(b.mentalText, 'Salud mental: Ansiedad · Le ayuda: ruido blanco o música; evitar esperas largas');
  assert.equal(b.tone, 'alert', 'una condición de salud mental pinta la franja en rojo');
  assert.equal(b.count, 1);
  assert.equal(b.allergyText, 'Sin alergias referidas');
  assert.equal(H.safetyBand({ mental_health: ['Ansiedad'], comfort_notes: 'Evitar la turbina' }).mentalText, 'Salud mental: Ansiedad · Le ayuda: Evitar la turbina');
  assert.equal(H.safetyBand({ mental_health: ['Ansiedad'] }).mentalText, 'Salud mental: Ansiedad');
  assert.deepEqual(H.safetyBand({ comfort_options: ['pausas'] }).mentalText, '', 'sin condición no hay línea');
});

test('Historia clínica → Seguridad clínica: fila «SALUD MENTAL» solo con datos; sin datos la vista es la de siempre', () => {
  const rows = (d) => H.readModel(d, {}).sections[0].rows;
  assert.equal(rows({}).length, 2);
  assert.equal(rows({ mental_health_status: 'pending' }).length, 2);
  const r = rows({ mental_health: ['Ansiedad'], comfort_options: ['pausas'], comfort_notes: 'Música suave' });
  assert.equal(r.length, 3);
  assert.deepEqual([r[2].label, r[2].state, r[2].lines], ['SALUD MENTAL', 'alert', ['Ansiedad', 'Qué le ayuda: pausas durante el tratamiento; Música suave']]);
  assert.equal(H.readModel({ mental_health: ['Ansiedad'] }, {}).sections[0].state, 'alert');
  assert.equal(rows({ mental_health: ['Ansiedad'] })[2].lines[1], 'Qué le ayuda: por preguntar');
  assert.equal(rows({ mental_health_status: 'no' })[2].state, 'ok');
});

test('editor: buildDocument guarda los campos nuevos; mergeSuggestion los suma sin borrar lo registrado', () => {
  const f = new Map([['mental_health_status', 'yes'], ['mental_health_other', 'Trastorno de pánico, Ansiedad'], ['comfort_notes', 'x'.repeat(400)]]);
  const form = { get: (k) => f.get(k) ?? null, getAll: (k) => ({ mental_health_opt: ['Ansiedad', 'Falsa'], comfort_options: ['pausas', 'ruido_blanco', 'nada'] })[k] || [] };
  const doc = H.buildDocument(form);
  assert.deepEqual(doc.mental_health, ['Ansiedad', 'Trastorno de pánico']);
  assert.deepEqual(doc.comfort_options, ['ruido_blanco', 'pausas']);
  assert.equal(doc.comfort_notes.length, 300);
  assert.equal(doc.mental_health_status, 'yes');
  const empty = H.buildDocument({ get: () => null, getAll: () => [] });
  assert.deepEqual([empty.mental_health, empty.mental_health_status, empty.comfort_options], [[], 'pending', []]);
  const m = H.mergeSuggestion({ mental_health: ['Depresión'], comfort_notes: 'Ya estaba' }, { mental_health: ['ansiedad', 'depresión'], comfort_options: ['senal', 'x'], comfort_notes: 'Nuevo' });
  assert.deepEqual(m.document.mental_health, ['Depresión', 'ansiedad']);
  assert.deepEqual(m.document.comfort_options, ['senal']);
  assert.equal(m.document.comfort_notes, 'Ya estaba\nNuevo');
  assert.equal(m.document.mental_health_status, 'yes');
  assert.ok(m.added.includes('Salud mental: ansiedad'));
  assert.deepEqual(H.mergeSuggestion({}, { mental_health: [], comfort_options: ['pausas'] }).document.comfort_options, [], 'sin condición no entra comodidad');
  const d = H.diff({ mental_health: [] }, { mental_health: ['Ansiedad'] });
  assert.ok(d.some((c) => c.section === 'safety' && /Salud mental agregada: Ansiedad/.test(c.text)));
  assert.deepEqual(H.diff({}, {}), []);
});

test('pantallas: nada de texto del servidor en innerHTML, franja roja con textContent, nada se guarda solo', () => {
  const p360 = read('smyl-patient-360.js');
  const fn = /function renderSafety\(s\)\{.*\}\n/.exec(p360)[0];
  assert.match(fn, /b\.mentalText/);
  assert.match(fn, /x\.textContent=txt/);
  assert.doesNotMatch(fn, /innerHTML/);
  assert.match(p360, /safety:function\(\)\{var b=H\.safetyBand\(.*?b\.mentalText/, 'Consulta también lo muestra');
  assert.match(p360, /name="mental_health_opt"/);
  assert.match(p360, /name="comfort_options"/);
  assert.match(page, /id="comfort-box" hidden/);
  assert.match(page, /<fieldset id="comfort-box" hidden><legend>¿Hay algo que le ayude a sentirse tranquilo en consulta o algo que prefiera evitar\? \(opcional\)/);
  assert.match(page, /function syncComfort/);
  const intake = read('smyl-interview-intake.js');
  assert.match(intake, /applyConditionEdits/);
  assert.doesNotMatch(intake, /smyl_save_patient_history/);
  for (const f of ['entrevista-inicial.html', 'smyl-history-model.js', 'smyl-interview-intake.js', 'smyl-patient-360.js', 'smyl-patient-360.css', 'app.html', 'sw.js']) assert.equal(read('mobile/www/' + f), read(f), f);
  assert.match(read('sw.js'), /-salud-mental-v1(?:-[a-z0-9]+)*';/);
});
