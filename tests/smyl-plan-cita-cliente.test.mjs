// Fase 6 · parte cliente: cita vinculada al plan de tratamiento (solo partes con cotización aceptada = ejecuciones).
//  - Agenda: SmylSchedule.forPatient(..., { procedure }) titula «Agendar: …», agenda como 'manual' y liga la cita tras crearla.
//  - Lista de procedimientos aceptados: «Agendar» / «Agendada: …» / «Quitar de la cita».
// La tarjeta de la consulta (casilla, siembra, hoja de firma) se prueba en smyl-protocolo-servicio-cargo.test.mjs.
// Las RPC son las de la migración de la Fase 6 (otro agente): aquí se usan con un doble; el SQL tiene su propia prueba.
// SMYL_MUTATE=<nombre> aplica una mutación: la prueba correspondiente debe fallar.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const chromium = (() => { try { return require('playwright').chromium; } catch { return null; } })();
const skip = !chromium && 'Playwright no está instalado';

const MUTATE = process.env.SMYL_MUTATE || '';
let safety = read('smyl-procedure-safety.js'), schedule = read('smyl-schedule.js');
const mutate = (which, from, to) => { const src = which === 's' ? schedule : safety; assert.ok(src.includes(from), 'mutación no aplicable: ' + from); const out = src.replace(from, to); if (which === 's') schedule = out; else safety = out; };
const MUTATIONS = {
  agenda_source_aceptada: () => mutate('s', "p_source:patientId&&!followUp&&!proc?'accepted_proposal':'manual'", "p_source:patientId&&!followUp?'accepted_proposal':'manual'"),
  agenda_no_liga: () => mutate('s', "if(proc){try{await rpc('smyl_link_appointment_procedure'", "if(false){try{await rpc('smyl_link_appointment_procedure'"),
  agenda_borra_si_falla_el_ligado: () => mutate('s', "linkWarning='La cita se agendó, pero no se pudo ligar", "throw new Error('x');linkWarning='La cita se agendó, pero no se pudo ligar"),
  lista_agendar_sin_permiso: () => mutate('p', 'if (!ok) return null;', ''),
  lista_se_rompe_sin_la_funcion: () => mutate('p', "}).then(null, function () { return null; });\n  }\n  function bookedText", "}).then(null, function (e) { throw e; });\n  }\n  function bookedText"),
  lista_permiso_ignorado: () => mutate('p', "return (res && res.data) === true;", 'return true;'),
  lista_quitar_sin_confirmar: () => mutate('p', "if (typeof window.confirm === 'function' && !window.confirm(", "if (false && !window.confirm(")
};
if (MUTATE) { assert.ok(MUTATIONS[MUTATE], 'mutación desconocida: ' + MUTATE); MUTATIONS[MUTATE](); }

/* ---------- Agenda ---------- */
test('agenda: opts.procedure titula «Agendar: …», preselecciona el servicio activo y agenda como manual (recibe avisos)', () => {
  // appointmentForm: se extrae la función con auxiliares de mentira para leer título y servicio elegido.
  const line = schedule.match(/  function appointmentForm\([^\n]*\n/)[0];
  const make = (services) => new Function('state', 'esc', 'fmtTime', 'localInput', 'defaultStart', 'professionalCanService', 'professionalCanBranch', 'patientField', 'options', 'window', line + '\nreturn appointmentForm;')(
    { services, professionals: [], branches: [], rooms: [], professional: '', branch: '' }, (t) => String(t), () => '', () => '', () => new Date('2026-12-10T10:00:00Z'), () => true, () => true, () => '', (list, label, sel) => '[' + (sel || '') + ']', {});
  const form = make([{ id: 's-resina', name: 'Resina', active: true }, { id: 's-vieja', name: 'Vieja', active: false }]);
  const html = form(null, null, 'pac1', null, null, false, null, { executionId: 'ex1', label: 'Resina diente 36', serviceId: 's-resina' });
  assert.match(html, /<h2>Agendar: Resina diente 36<\/h2>/);
  assert.match(html, /ligada a este procedimiento aceptado/);
  assert.match(html, /Tratamiento<select[^>]*>[^\[]*\[s-resina\]/, 'servicio preseleccionado');
  assert.doesNotMatch(form(null, null, 'pac1', null, null, false, null, { executionId: 'ex1', label: 'X', serviceId: 's-vieja' }), /\[s-vieja\]/, 'un servicio inactivo no se preselecciona');
  assert.match(form(null, null, 'pac1'), /<h2>Primera cita del tratamiento<\/h2>/, 'sin procedure: todo como hoy');
  // Creación: manual (no accepted_proposal) y ligado tras crear; si el ligado falla, la cita queda y se avisa.
  assert.match(schedule, /p_source:patientId&&!followUp&&!proc\?'accepted_proposal':'manual'/);
  const m = schedule.match(/await rpc\('smyl_create_appointment'[\s\S]*?\n\s+var googleChangeId/);
  assert.ok(m && /if\(proc\)\{try\{await rpc\('smyl_link_appointment_procedure',\{p_appointment_id:appointmentId,p_execution_id:proc\.executionId\}\);\}catch\(linkErr\)\{linkWarning='La cita se agendó, pero no se pudo ligar a «'\+proc\.label\+'»: '\+String\(linkErr&&linkErr\.message\|\|'motivo desconocido'\);\}\}/.test(m[0]), 'el ligado va después de crear, en su propio try (un fallo no borra ni revierte la cita)');
  assert.ok(m[0].indexOf("smyl_create_appointment") < m[0].indexOf('smyl_link_appointment_procedure'));
  assert.match(schedule, /if\(linkWarning\)notify\(linkWarning,'error'\);/);
  assert.doesNotMatch(m[0], /smyl_cancel_appointment|\.delete\(/, 'no se borra la cita si el ligado falla');
  assert.match(schedule, /var proc=opts&&opts\.procedure&&opts\.procedure\.executionId&&patientId&&!request\?\{/);
});

/* ---------- Lista de procedimientos aceptados ---------- */
const ROWS = [
  { id: 'e1', status: 'accepted', revision: 1, item_snapshot: { label: 'Resina diente 36', teeth: ['36'], surfaces: ['O'], service_id: 's-resina' } },
  { id: 'e2', status: 'accepted', revision: 1, item_snapshot: { label: 'Endodoncia 46', teeth: ['46'] } },
  { id: 'e3', status: 'in_progress', revision: 2, item_snapshot: { label: 'Limpieza' } },
  { id: 'e4', status: 'completed', revision: 3, item_snapshot: { label: 'Corona' } }
];
async function withList(fn) {
  const browser = await chromium.launch(); const page = await browser.newPage(); page.setDefaultTimeout(5000);
  try {
    await page.setContent('<div id="h"></div>'); await page.addScriptTag({ content: safety });
    await page.addScriptTag({ content: `
      window.__log = { rpc: [], sched: [], confirms: [] }; window.__cfg = {};
      window.confirm = (t) => { window.__log.confirms.push(t); return window.__cfg.confirm !== false; };
      window.SmylSchedule = { forPatient: (...a) => window.__log.sched.push(JSON.parse(JSON.stringify(a))) };
      window.sb = { rpc: async (n, a) => {
        window.__log.rpc.push([n, a]); const c = window.__cfg;
        if (n === 'smyl_sync_procedure_executions_v1') return { data: c.rows };
        if (n === 'smyl_patient_procedure_appointments') return c.apptError ? { error: c.apptError } : { data: c.appts };
        if (n === 'smyl_unlink_appointment_procedure') { if (c.unlinkError) return { error: c.unlinkError }; c.appts = []; return { data: { ok: true } }; }
        return { data: null };
      } };
      window.__wait = (ms) => new Promise((ok) => setTimeout(ok, ms || 30));
      window.__mount = async (cfg, opts) => { window.__cfg = cfg; window.__log.rpc.length = 0; window.__log.sched.length = 0; window.__log.confirms.length = 0; const h = document.getElementById('h'); h.replaceChildren();
        await window.SmylProcedureSafety.renderAccepted(h, Object.assign({ tenant: 't1', patient: 'pac1', treatmentId: 'tr1', canSchedule: true }, opts || {})); return h; };
    ` });
    return await fn(page);
  } finally { await browser.close(); }
}
const buttons = '(h) => [...h.querySelectorAll("article")].map((a) => [...a.querySelectorAll("button")].map((b) => b.textContent).join("|"))';

test('lista de aceptados: «Agendar» solo en partes aceptadas; abre la agenda con la parte (id, nombre y servicio)', { skip }, async () => {
  const out = await withList((page) => page.evaluate(async ([rows, buttons]) => {
    const h = await window.__mount({ rows, appts: [] }); const r = {};
    r.botones = eval(buttons)(h); r.rpc = window.__log.rpc.map((x) => x[0]);
    h.querySelector('.cw-procedure-book').click(); r.agenda = window.__log.sched;
    return r;
  }, [ROWS, buttons]));
  assert.deepEqual(out.botones, ['Agendar|Registrar', 'Agendar|Registrar', 'Revisar y firmar', 'Ver nota']);
  assert.ok(out.rpc.includes('smyl_patient_procedure_appointments'));
  assert.deepEqual(out.agenda, [['pac1', null, { procedure: { executionId: 'e1', label: 'Resina diente 36', serviceId: 's-resina' } }]]);
});

test('lista de aceptados: con cita viva muestra «Agendada: día y hora» y «Quitar de la cita» (con confirmación) en lugar de «Agendar»', { skip }, async () => {
  const out = await withList((page) => page.evaluate(async ([rows, buttons]) => {
    const appts = [{ execution_id: 'e1', appointment_id: 'a1', starts_at: '2026-12-15T16:30:00.000Z', appointment_status: 'confirmed' }];
    let h = await window.__mount({ rows, appts: appts.slice() }); const r = {};
    r.texto = [...h.querySelectorAll('article')][0].textContent; r.botones = eval(buttons)(h);
    r.otra = [...h.querySelectorAll('article')][1].textContent.includes('Agendada');
    // Cancelar la confirmación: no se llama al servidor.
    window.__cfg.confirm = false; h.querySelector('.cw-procedure-unlink').click(); await window.__wait(30);
    r.sinConfirmar = [window.__log.rpc.filter((x) => x[0] === 'smyl_unlink_appointment_procedure').length, window.__log.confirms.length];
    window.__cfg.confirm = true; h.querySelector('.cw-procedure-unlink').click(); await window.__wait(80);
    r.unlink = window.__log.rpc.filter((x) => x[0] === 'smyl_unlink_appointment_procedure');
    r.despues = eval(buttons)(h);
    // Un error al quitar se dice y la lista sigue.
    h = await window.__mount({ rows, appts: appts.slice(), unlinkError: new Error('La parte ya no está aceptada.') }); h.querySelector('.cw-procedure-unlink').click(); await window.__wait(50);
    r.error = [h.querySelector('.cw-procedure-unlink-error').textContent, h.querySelector('.cw-procedure-unlink').disabled];
    return r;
  }, [ROWS, buttons]));
  assert.match(out.texto, /Agendada: .*(dic|2026|15|16|10|11)/i); assert.match(out.texto, /Quitar de la cita/);
  assert.deepEqual(out.botones, ['Quitar de la cita|Registrar', 'Agendar|Registrar', 'Revisar y firmar', 'Ver nota'], 'la parte agendada ya no ofrece «Agendar»');
  assert.equal(out.otra, false);
  assert.deepEqual(out.sinConfirmar, [0, 1], 'sin confirmar no se desliga');
  assert.deepEqual(out.unlink, [['smyl_unlink_appointment_procedure', { p_appointment_id: 'a1' }]]);
  assert.deepEqual(out.despues, ['Agendar|Registrar', 'Agendar|Registrar', 'Revisar y firmar', 'Ver nota'], 'tras quitarla, la lista se vuelve a leer');
  assert.deepEqual(out.error, ['La parte ya no está aceptada.', false]);
});

test('lista de aceptados: sin la función en el servidor (PGRST202/42883), sin permiso de agenda o con otro fallo, la lista queda como siempre y no se rompe', { skip }, async () => {
  const out = await withList((page) => page.evaluate(async ([rows, buttons]) => {
    const r = {}, snap = (h) => [eval(buttons)(h), h.querySelector('.cw-procedure-error') === null, h.textContent.includes('Agendada'), h.textContent.includes('PGRST')];
    r.pgrst = snap(await window.__mount({ rows, apptError: { code: 'PGRST202', message: 'Could not find the function public.smyl_patient_procedure_appointments' } }));
    r.pg = snap(await window.__mount({ rows, apptError: { code: '42883', message: 'function does not exist' } }));
    r.otro = snap(await window.__mount({ rows, apptError: new Error('boom') }));
    r.sinPermiso = snap(await window.__mount({ rows, appts: [] }, { canSchedule: false })); r.sinPermisoRpc = window.__log.rpc.map((x) => x[0]);
    window.SmylSchedule = undefined; r.sinAgenda = snap(await window.__mount({ rows, appts: [] }));
    return r;
  }, [ROWS, buttons]));
  const igual = [['Registrar', 'Registrar', 'Revisar y firmar', 'Ver nota'], true, false, false];
  for (const k of ['pgrst', 'pg', 'otro', 'sinPermiso', 'sinAgenda']) assert.deepEqual(out[k], igual, k);
  assert.ok(!out.sinPermisoRpc.includes('smyl_patient_procedure_appointments'), 'sin permiso no se consulta');
});

test('lista de aceptados: sin opts.canSchedule se pregunta smyl_has_permission(schedule.manage) al servidor', { skip }, async () => {
  const out = await withList((page) => page.evaluate(async ([rows, buttons]) => {
    const r = {};
    const roles = (perms) => { const base = window.sb.rpc; window.sb.rpc = async (n, a) => n === 'smyl_has_permission' ? (window.__log.rpc.push([n, a]), { data: a.p_permission === 'schedule.manage' && perms.includes('schedule.manage') }) : base(n, a); };
    roles(['clinical.read']); let h = await window.__mount({ rows, appts: [] }, { canSchedule: undefined, tenant: 'ta' }); r.sin = eval(buttons)(h)[0];
    roles(['schedule.manage']); h = await window.__mount({ rows, appts: [] }, { canSchedule: undefined, tenant: 'tb' }); r.con = eval(buttons)(h)[0];
    r.pregunta = window.__log.rpc.some((x) => x[0] === 'smyl_has_permission' && x[1].p_tenant_id === 'tb' && x[1].p_permission === 'schedule.manage');
    return r;
  }, [ROWS, buttons]));
  assert.equal(out.sin, 'Registrar'); assert.equal(out.con, 'Agendar|Registrar'); assert.equal(out.pregunta, true);
});

test('copias en mobile/www idénticas y texto del servidor con textContent', () => {
  for (const f of ['smyl-schedule.js', 'smyl-procedure-safety.js', 'smyl-protocol-checklist.js', 'smyl-consultorio.js', 'smyl-patient-360.js']) assert.equal(read(f), read('mobile/www/' + f), f);
  const ps = read('smyl-procedure-safety.js'), part = ps.slice(ps.indexOf('function scheduleInfo'), ps.indexOf('return {\n    ANESTHETICS'));
  assert.doesNotMatch(part.slice(part.indexOf('function bookedText'), part.indexOf('function renderAccepted') > 0 ? part.indexOf('function renderAccepted') : undefined), /innerHTML/);
  assert.match(ps, /when\.textContent = bookedText\(cita\.startsAt\)/);
  assert.match(ps, /bad\.textContent = \(error && error\.message\)/);
});
