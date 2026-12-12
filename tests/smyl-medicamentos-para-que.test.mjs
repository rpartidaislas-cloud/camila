// Medicamentos, etapa 2a: «¿Para qué lo toma?», «No recuerdo el nombre» y avisos de seguridad en la entrevista inicial (formulario y voz),
// y el mismo dato en la historia de la clínica. Nunca se sugieren nombres de medicamentos ni dosis.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { webcrypto, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import * as C from '../supabase/functions/_shared/mila-interview-contract.mjs';
import { reviewSections } from '../supabase/functions/_shared/smyl-intake-voice.mjs';

const require = createRequire(import.meta.url);
const H = require('../smyl-history-model.js');
let JSDOM = null, VirtualConsole = null;
try { ({ JSDOM, VirtualConsole } = require(require.resolve('jsdom', { paths: [...(process.env.SMYL_JSDOM_DIR ? [resolve(process.env.SMYL_JSDOM_DIR)] : []), resolve('.')] }))); } catch { /* sin jsdom */ }
const pantalla = { skip: JSDOM ? false : 'Define SMYL_JSDOM_DIR (carpeta con node_modules/jsdom) para ejecutar la pantalla.' };
const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const page = read('entrevista-inicial.html');

// ---------------------------------------------------------------- contrato
test('contrato: la lista de motivos y el texto de «no recuerda» son los decididos', () => {
  assert.deepEqual(C.MED_REASON_OPTIONS.map((o) => o[0]), ['presion', 'azucar', 'corazon', 'coagulacion', 'estomago', 'dolor', 'tiroides', 'colesterol', 'animo', 'huesos', 'hormonas', 'reservado', 'otro']);
  assert.equal(C.MED_REASON_OPTIONS.find((o) => o[0] === 'coagulacion')[1], 'Para que la sangre no coagule');
  assert.equal(C.MED_NAME_UNKNOWN, 'No recuerda el nombre');
  assert.match(read('supabase/functions/_shared/mila-interview-contract.mjs'), /BORRADOR: «¿Para qué lo toma\?»/);
});

test('buildFromForm: conserva el motivo, usa «No recuerda el nombre» y descarta filas vacías', () => {
  const r = C.buildFromForm({
    medications_status: 'yes',
    medications: [
      { name: 'Losartán', dose: '50 mg', frequency: 'cada 24 horas', reason: 'La presión', name_unknown: false },
      { name: '', dose: '', frequency: '', reason: 'El azúcar (diabetes)', name_unknown: true },
      { name: '', dose: '', frequency: '', reason: 'La presión', name_unknown: false },
      { name: '  ', dose: '', frequency: '', reason: '', name_unknown: false },
      { name: 'Aspirina', reason: 'x'.repeat(200) },
    ],
  });
  const m = r.document.medication_records;
  assert.equal(m.length, 3);
  assert.deepEqual(m[0], { name: 'Losartán', dose: '50 mg', frequency: 'cada 24 horas', reason: 'La presión', changed_at: '' });
  assert.equal(m[1].name, C.MED_NAME_UNKNOWN);
  assert.equal(m[1].reason, 'El azúcar (diabetes)');
  assert.equal(m[2].reason.length, 80);
  assert.ok(r.follow_ups.includes('Confirmar nombre del medicamento (pedir la caja o la receta)'));
  assert.ok(r.follow_ups.includes('Confirmar dosis de los medicamentos que refirió'));
  const sin = C.buildFromForm({ medications_status: 'yes', medications: [{ name: 'Losartán', dose: '50 mg', reason: 'La presión' }] });
  assert.equal(sin.follow_ups.some((f) => /nombre del medicamento/.test(f)), false);
  // un nombre escrito gana sobre la casilla
  assert.equal(C.buildFromForm({ medications: [{ name: 'Metformina', name_unknown: true }] }).document.medication_records[0].name, 'Metformina');
});

function historia(records) {
  const sec = { status: 'not_asked', records: [] };
  return { alerts: { status: 'not_asked', items: [] }, allergies: sec, conditions: sec, medications: { status: 'yes', records }, surgeries: sec,
    mental_health: { status: 'not_asked', items: [], comfort: [], comfort_notes: '' },
    dental: { status: 'not_asked', history_text: '', last_visit: '', quote: '' }, habits: { status: 'not_asked', text: '', quote: '' },
    emergency_contact: { text: '', quote: '' }, notes: '', follow_ups: [] };
}
test('normalizeHistory: conserva el motivo (80) y el centinela agrega la pregunta de seguimiento', () => {
  const transcript = 'Paciente: tomo una pastilla para la presión pero no recuerdo cómo se llama';
  const r = C.normalizeHistory(historia([
    { name: 'no recuerda el NOMBRE', dose: '', frequency: '', reason: 'la presión', changed_at: '', quote: 'para la presión' },
    { name: 'Losartán', dose: '50 mg', frequency: '', reason: 'y'.repeat(120), changed_at: '', quote: '' },
  ]), transcript);
  const m = r.document.medication_records;
  assert.equal(m[0].name, 'No recuerda el nombre');
  assert.equal(m[0].reason, 'la presión');
  assert.equal(m[1].reason.length, 80);
  assert.equal(r.follow_ups[0], 'Confirmar nombre del medicamento (pedir la caja o la receta)');
  const otro = C.normalizeHistory(historia([{ name: 'Losartán', dose: '50 mg', frequency: '', reason: '', changed_at: '', quote: '' }]), transcript);
  assert.equal(otro.follow_ups.some((f) => /nombre del medicamento/.test(f)), false);
});

test('voz: el esquema pide motivo; el prompt y la guía lo piden sin sugerir medicamentos', () => {
  const rec = C.HISTORY_SCHEMA.properties.medications.properties.records.items;
  assert.ok('reason' in rec.properties && rec.required.includes('reason'));
  assert.match(C.HISTORY_PROMPT, /reason = para qué/);
  assert.match(C.HISTORY_PROMPT, /"No recuerda el nombre" \(exacto\)/);
  assert.match(C.HISTORY_PROMPT, /Nunca inventes nombres de medicamentos ni dosis/);
  const q = C.INTERVIEW_GUIDE.find((s) => s.key === 'medications').questions;
  assert.equal(q[0], '¿Qué medicamentos toma actualmente?');
  assert.match(q[1], /^¿Para qué toma cada uno\?/);
  assert.match(q[2], /lleve la caja o la receta a su cita/);
  assert.match(q[3], /¿alguno es para que la sangre no coagule\?/);
  const ins = C.buildInterviewerInstructions('Ana', { intake: true });
  assert.match(ins, /Nunca sugieras nombres de medicamentos ni dosis; si no los recuerda, registra para qué lo toma\./);
  assert.match(ins, /¿Para qué toma cada uno\?/);
  assert.match(ins, /Si pregunta si debe suspender, cambiar o seguir tomando un medicamento, no lo indiques: dile que no cambie nada por su cuenta/);
  assert.match(ins, /que lo comente con el equipo de la clínica\./, 'en la entrevista inicial aún no hay doctor');
  assert.match(C.buildInterviewerInstructions('Ana', {}), /no cambie nada por su cuenta, que siga lo que le indicó su médico y que lo comente con el doctor en su cita\./);
});

test('summarizeKnownHistory incluye el motivo entre paréntesis y no cambia sin él', () => {
  const o = C.summarizeKnownHistory({ medication_records: [{ name: 'Losartán', dose: '50 mg', reason: 'La presión' }, { name: 'Metformina' }] });
  assert.ok(o.includes('Medicamentos: Losartán 50 mg (La presión); Metformina'));
});

test('reviewSections: la línea del medicamento dice para qué lo toma', () => {
  const s = reviewSections({ document: { medication_records: [{ name: 'Losartán', dose: '50 mg', frequency: '', reason: 'La presión' }, { name: 'Metformina', dose: '', frequency: '' }] }, coverage: { medications: 'yes' } });
  const lines = s.find((x) => x.title === 'Medicamentos').lines;
  assert.deepEqual(lines, ['Losartán · 50 mg · para: La presión', 'Metformina']);
});

// ---------------------------------------------------------------- historia de la clínica
test('historia: el resumen muestra el motivo; sin motivo queda exactamente igual', () => {
  assert.equal(H.summaries.medication({ name: 'No recuerda el nombre', reason: 'La presión' }), 'No recuerda el nombre · para: La presión');
  assert.equal(H.summaries.medication({ name: 'Losartán', dose: '50 mg', frequency: 'cada 24 horas', changed_at: '' }), 'Losartán · 50 mg · cada 24 horas');
  assert.ok(H.RECORD_KINDS.medication.fields.includes('reason'));
});
test('historia: buildDocument guarda el motivo y mergeSuggestion y diff lo respetan', () => {
  const f = new FormData();
  for (const [k, v] of [['medication_name[]', 'Losartán'], ['medication_dose[]', '50 mg'], ['medication_frequency[]', ''], ['medication_reason[]', 'La presión'], ['medication_changed_at[]', '']]) f.append(k, v);
  const doc = H.buildDocument(f);
  assert.equal(doc.medication_records[0].reason, 'La presión');
  const merged = H.mergeSuggestion({}, { medication_records: [{ name: 'No recuerda el nombre', reason: 'El corazón' }] });
  assert.equal(merged.document.medication_records[0].reason, 'El corazón');
  const d = H.diff({ medication_records: [{ name: 'Losartán', reason: '' }] }, { medication_records: [{ name: 'Losartán', reason: 'La presión' }] });
  assert.ok(d.some((x) => /para qué/.test(JSON.stringify(x))), JSON.stringify(d));
});
test('historia: mergeSuggestion no junta dos «No recuerda el nombre» con distinto motivo (ni en la misma entrevista ni con uno guardado)', () => {
  const U = 'No recuerda el nombre';
  const a = H.mergeSuggestion({}, { medication_records: [{ name: U, reason: 'La presión' }, { name: U, reason: 'El azúcar (diabetes)' }] });
  assert.deepEqual(a.document.medication_records.map((m) => m.reason), ['La presión', 'El azúcar (diabetes)']);
  assert.equal(a.added.length, 2);
  const b = H.mergeSuggestion({ medications_status: 'yes', medication_records: [{ name: U, reason: 'La presión' }] }, { medication_records: [{ name: U, reason: 'El corazón' }, { name: U, reason: 'La presión' }] });
  assert.deepEqual(b.document.medication_records.map((m) => m.reason), ['La presión', 'El corazón'], 'el idéntico no se duplica');
  assert.deepEqual(b.added, ['Medicamento: No recuerda el nombre (para: El corazón)']);
  const c = H.mergeSuggestion({ medication_records: [{ name: 'Losartán', dose: '50 mg' }] }, { medication_records: [{ name: 'losartán', dose: '100 mg' }] });
  assert.equal(c.document.medication_records.length, 1, 'con nombre real se sigue emparejando por nombre');
});
test('ficha: el editor tiene «¿Para qué lo toma?» y la copia del celular es idéntica', () => {
  const p360 = read('smyl-patient-360.js');
  assert.match(p360, /historyRecordInput\('¿Para qué lo toma\?',H\.inputName\('medication','reason'\)/);
  assert.match(p360, /reason:clean\(row\.reason\)/);
  for (const f of ['entrevista-inicial.html', 'smyl-history-model.js', 'smyl-patient-360.js', 'app.html', 'sw.js']) assert.equal(read('mobile/www/' + f), read(f), f);
  assert.match(read('app.html'), /smyl-history-model\.js\?v=8/);
  assert.match(read('sw.js'), /smyl-history-model\.js\?v=8/);
  assert.match(read('sw.js'), /smyl-patient-360\.js\?v=87/);
  assert.match(read('sw.js'), /-medicamentos-para-que-v2(?:-[a-z0-9]+)*';/);
});

// ---------------------------------------------------------------- página
test('página: la lista de motivos es copia exacta del contrato y no hay sugerencias de medicamentos', () => {
  const m = /var MED_REASONS=(\[.*?\]\]);/s.exec(page);
  assert.ok(m);
  assert.deepEqual(JSON.parse(m[1].replace(/'/g, '"')), C.MED_REASON_OPTIONS);
  assert.doesNotMatch(page, /<datalist/);
});

function pagina(t) {
  let html = read('entrevista-inicial.html');
  html = html.replace('<script src="smyl-privacy-notice.js?v=3"></script>', () => '<script>' + read('smyl-privacy-notice.js') + '</script>').replace('<script src="smyl-mila-rt-voice.js?v=4"></script>', '');
  const sent = [];
  const device = randomBytes(32).toString('base64url');
  const vc = new VirtualConsole(); vc.on('jsdomError', (e) => { console.error('JSDOMERR', e.message); });
  const dom = new JSDOM(html, {
    virtualConsole: vc, url: 'https://example.test/entrevista-inicial.html#t=' + 'a'.repeat(43), runScripts: 'dangerously', pretendToBeVisual: true,
    beforeParse(w) {
      w.scrollTo = () => {}; w.Element.prototype.scrollIntoView = () => {};
      Object.defineProperty(w, 'crypto', { value: webcrypto, configurable: true });
      w.TextEncoder = TextEncoder;
      w.fetch = async (url, init) => {
        const b = JSON.parse(init.body); sent.push(b);
        const out = b.action === 'pair'
          ? { ok: true, id: '3f2b8f0e-1c2d-4e5f-8a9b-0c1d2e3f4a5b', device, clinic_name: 'Clínica de prueba', branch_name: '', status: 'sent', expires_at: '2027-01-01T00:00:00Z', notice_version: 'smyl-integral-2026-11-v3', contact: null, consent: false, voice: { available: false } }
          : { ok: true };
        return { ok: true, status: 200, json: async () => out };
      };
    },
  });
  t.after(() => dom.window.close());
  const w = dom.window, d = w.document, $ = (id) => d.getElementById(id);
  const until = async (fn, what) => { for (let i = 0; i < 200; i++) { if (fn()) return; await new Promise((r) => setTimeout(r, 5)); } throw new Error('no llegó: ' + what); };
  const visible = () => [...d.querySelectorAll('main > section')].filter((s) => !s.hidden).map((s) => s.id);
  const fire = (el, type = 'change') => el.dispatchEvent(new w.Event(type, { bubbles: true, cancelable: true }));
  return { w, d, $, sent, until, visible, fire };
}
async function alFormulario(p) {
  await p.until(() => p.visible().join() === 'v-welcome', 'bienvenida');
  p.$('welcome-go').click(); p.$('who-self').click();
  p.$('notice-check').checked = true; p.fire(p.$('notice-check'));
  p.$('notice-go').click();
  await p.until(() => p.visible().join() === 'v-contact', 'datos');
  p.$('c-nombre').value = 'Marisol'; p.$('c-telefono').value = '55 1234 5678';
  p.$('contact-form').dispatchEvent(new p.w.Event('submit', { cancelable: true }));
  await p.until(() => p.visible().join() === 'v-form', 'formulario');
  const f = p.$('pv-form-el');
  for (const n of ['reason', 'notes']) if (!f[n]) Object.defineProperty(f, n, { value: f.querySelector(`[name="${n}"]`) });
  const radio = (name, value) => { const el = p.d.querySelector(`#pv-form-el [name="${name}"][value="${value}"]`); el.checked = true; p.fire(el); };
  radio('allergies_status', 'no'); radio('medications_status', 'yes');
}
const row = (p) => p.d.querySelector('[data-rows="medications"] .rowx');
const alerta = (p, v) => p.d.querySelector(`#alert-opts input[value="${v}"]`);
const elegir = (p, r, key) => { const sel = r.querySelector('[data-med-reason]'); sel.value = key; p.fire(sel); };
const enviar = async (p) => { p.$('pv-form-el').dispatchEvent(new p.w.Event('submit', { cancelable: true })); await p.until(() => p.sent.some((b) => b.action === 'submit') || !p.$('form-error').hidden, 'envío'); return p.sent.find((b) => b.action === 'submit'); };

test('página: «No recuerdo el nombre» apaga el nombre y se manda name_unknown con el motivo', pantalla, async (t) => {
  const p = pagina(t); await alFormulario(p);
  assert.equal(p.$('med-help').hidden, false);
  assert.equal(p.$('med-help').textContent, 'Si no recuerda algún nombre o dosis, no se preocupe: lleve a su cita la caja o la receta.');
  const r = row(p);
  assert.equal(r.querySelector('[data-med-reason]').options.length, 14);
  const nm = r.querySelector('[data-k=name]'); nm.value = 'algo';
  const cb = r.querySelector('[data-k=name_unknown]'); cb.checked = true; p.fire(cb);
  assert.equal(nm.disabled, true); assert.equal(nm.value, '');
  elegir(p, r, 'presion');
  const sub = await enviar(p);
  assert.deepEqual(sub.answers.medications, [{ name: '', name_unknown: true, dose: '', frequency: '', reason: 'La presión' }]);
  const r2 = C.buildFromForm(sub.answers);
  assert.equal(r2.document.medication_records[0].name, C.MED_NAME_UNKNOWN);
});

test('página: «Otra cosa» pide texto corto; una fila con motivo pero sin nombre ni casilla no se envía', pantalla, async (t) => {
  const p = pagina(t); await alFormulario(p);
  const r = row(p);
  const other = r.querySelector('[data-med-other]');
  assert.equal(other.hidden, true);
  elegir(p, r, 'otro'); assert.equal(other.hidden, false); assert.equal(other.maxLength, 80);
  other.value = 'Para la tos';
  await enviar(p);
  assert.equal(p.$('form-error').hidden, false);
  assert.match(p.$('form-error').textContent, /No recuerdo el nombre/);
  assert.equal(p.sent.some((b) => b.action === 'submit'), false);
  r.querySelector('[data-k=name]').value = 'Jarabe';
  const sub = await enviar(p);
  assert.equal(sub.answers.medications[0].reason, 'Para la tos');
  assert.equal(sub.answers.medications[0].name_unknown, false);
});

test('página: solo el anticoagulante se marca de antemano con aviso; «Los huesos» no marca nada', pantalla, async (t) => {
  const p = pagina(t); await alFormulario(p);
  const r = row(p);
  assert.equal(alerta(p, 'anticoagulante').checked, false);
  elegir(p, r, 'coagulacion');
  assert.equal(alerta(p, 'anticoagulante').checked, true);
  const note = r.querySelector('[data-med-note]');
  assert.equal(note.hidden, false);
  assert.equal(note.textContent, 'También marcamos “Tomo anticoagulantes o aspirina diaria” en Para su seguridad. Quítelo si no aplica.');
  // reversible: la persona lo quita y cambiar de motivo no lo vuelve a tocar
  alerta(p, 'anticoagulante').checked = false; p.fire(alerta(p, 'anticoagulante'));
  assert.equal(note.hidden, true, 'el aviso se quita en cuanto la persona quita la alerta');
  elegir(p, r, 'presion');
  assert.equal(alerta(p, 'anticoagulante').checked, false);
  assert.equal(note.hidden, true);
  elegir(p, r, 'coagulacion'); elegir(p, r, 'huesos');
  assert.equal(alerta(p, 'bifosfonatos').checked, false, '«Los huesos» no marca bifosfonatos');
  assert.equal(alerta(p, 'anticoagulante').checked, true, 'nunca se desmarca solo');
  assert.equal(note.hidden, false);
  assert.equal(note.textContent, 'Si sabe que su medicamento para los huesos aparece en «Para su seguridad», márquelo ahí. Si no está seguro, déjelo así y lleve la caja o la receta a su cita.');
  r.querySelector('[data-k=name]').value = 'Pastilla';
  const sub = await enviar(p);
  assert.ok(!sub.answers.alerts.includes('bifosfonatos'));
  const built = C.buildFromForm(sub.answers);
  assert.ok(built.follow_ups.includes('Confirmar qué medicamento toma para los huesos (pedir la caja o la receta)'), JSON.stringify(built.follow_ups));
});

test('página: «El corazón» pregunta si es para no coagular y solo «Sí» marca la alerta', pantalla, async (t) => {
  const p = pagina(t); await alFormulario(p);
  const r = row(p);
  const heart = r.querySelector('[data-med-heart]');
  assert.equal(heart.hidden, true);
  elegir(p, r, 'corazon');
  assert.equal(heart.hidden, false);
  assert.match(heart.textContent, /¿Alguno de estos es para que la sangre no coagule\?/);
  assert.equal(alerta(p, 'anticoagulante').checked, false);
  const no = r.querySelector('[data-med-heartq][value="no"]'); no.checked = true; p.fire(no);
  assert.equal(alerta(p, 'anticoagulante').checked, false);
  const si = r.querySelector('[data-med-heartq][value="yes"]'); si.checked = true; p.fire(si);
  assert.equal(alerta(p, 'anticoagulante').checked, true);
  assert.equal(r.querySelector('[data-med-note]').hidden, false);
  r.querySelector('[data-k=name]').value = 'Warfarina';
  const sub = await enviar(p);
  assert.equal(sub.answers.medications[0].reason, 'El corazón');
  assert.ok(sub.answers.alerts.includes('anticoagulante'));
});

test('página: el borrador guarda «No recuerdo el nombre» y el motivo (la restauración no se probó en pantalla)', pantalla, async (t) => {
  const p = pagina(t); await alFormulario(p);
  const r = row(p);
  const cb = r.querySelector('[data-k=name_unknown]'); cb.checked = true; p.fire(cb);
  elegir(p, r, 'otro'); r.querySelector('[data-med-other]').value = 'Para dormir';
  await new Promise((x) => setTimeout(x, 500));
  const key = [...Array(p.w.sessionStorage.length).keys()].map((i) => p.w.sessionStorage.key(i)).find((k) => k.startsWith('smyl-intake-form-'));
  const saved = JSON.parse(p.w.sessionStorage.getItem(key));
  assert.deepEqual(saved.medications, [{ name: '', name_unknown: true, dose: '', frequency: '', reason: 'Para dormir' }]);
});
