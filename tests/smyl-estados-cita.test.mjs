// Estados de cita: un solo nombre en español, el mismo de la Agenda, en toda la ficha.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const js = read('smyl-patient-360.js');
const fn = (name) => { const m = new RegExp(`  (?:var ${name}=\\{[^\\n]*\\};|function ${name}\\([^\\n]*\\}\\n)`).exec(js); assert.ok(m, name); return m[0]; };
const appointmentStatus = new Function(`${fn('VISIT_STATUS')}${fn('appointmentStatus')}return appointmentStatus;`)();

test('mismos nombres que la Agenda y nunca el código en inglés', () => {
  const agenda = /var STATUS = (\{[^}]*\})/.exec(read('smyl-schedule.js'))[1];
  const agendaMap = new Function(`return ${agenda}`)();
  for (const [code, label] of Object.entries(agendaMap)) assert.equal(appointmentStatus(code), label, code);
  for (const code of ['scheduled', 'pending', 'checked_in', 'rescheduled', 'algo_nuevo', '', null]) assert.doesNotMatch(appointmentStatus(code), /[a-z]+_[a-z]+|^[a-z_]+$/, String(code));
  assert.equal(appointmentStatus('algo_nuevo'), 'Registrada');
});

test('«Citas y materiales» y las tarjetas usan esa misma función', () => {
  assert.match(js, /data-status="'\+esc\(a\.status\)\+'">'\+esc\(appointmentStatus\(a\.status\)\)\+'<\/span>/);
  assert.doesNotMatch(js, /esc\(a\.status\)\+'<\/span>/);
  assert.doesNotMatch(js, /VISIT_STATUS\[[^\]]+\]\|\|(?!'Registrada')/, 'nadie cae al código en inglés');
  assert.doesNotMatch(read('smyl-patient-360.css'), /\.p360-appointment-list \[data-status\]\{[^}]*uppercase/);
  for (const f of ['smyl-patient-360.js', 'smyl-patient-360.css', 'app.html', 'sw.js']) assert.equal(read(f), read('mobile/www/' + f), f);
});
