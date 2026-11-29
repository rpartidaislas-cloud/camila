import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const js = readFileSync(new URL('../smyl-treatment-scheduler.js', import.meta.url), 'utf8');
const finance = readFileSync(new URL('../smyl-finance.js', import.meta.url), 'utf8');
const app = readFileSync(new URL('../app.html', import.meta.url), 'utf8');
const sw = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');

test('propone una cita por concepto con los RPC de la Agenda y nada se agenda sin confirmar', () => {
  assert.match(js, /rpc\('smyl_schedule_free_slots'/);
  assert.match(js, /rpc\('smyl_create_appointment'/);
  assert.match(js, /rpc\('smyl_link_appointment_quote_item'/);
  assert.match(js, /p_source: 'accepted_proposal'/);
  assert.match(js, /Nada se agenda hasta que confirmes/);
  assert.match(js, /p_limit: 1/);
});

test('un reintento no duplica citas y lo que falla se queda para reintentar', () => {
  assert.match(js, /r\.appointmentId \|\| \(r\.appointmentId = uuid\(\)\)/);
  assert.match(js, /duplicate\|already exists\|23505/);
  assert.match(js, /r\.status = 'done'/);
  assert.match(js, /state\.rows\.filter\(function \(r\) \{ return r\.include && r\.status !== 'done' && r\.start; \}\)/);
});

test('Cobros ofrece el paso opcional «Planear las citas» solo con permiso de agenda', () => {
  assert.match(finance, /function treatmentConcepts\(batch\)/);
  assert.match(finance, /state\.canSchedule&&window\.SmylTreatmentScheduler&&treatmentConcepts\(batch\)\.length/);
  assert.match(finance, /data-step-plan-visits/);
  assert.match(finance, /window\.SmylTreatmentScheduler\.open\(\{patientId:pid/);
});

test('el módulo y su hoja de estilos cargan y viajan en la PWA', () => {
  assert.match(app, /smyl-treatment-scheduler\.js\?v=1/);
  assert.match(app, /smyl-treatment-scheduler\.css\?v=1/);
  assert.match(sw, /smyl-treatment-scheduler\.js\?v=1/);
  assert.match(sw, /citas-del-tratamiento-v1/);
  assert.doesNotMatch(js, /localStorage/);
});
