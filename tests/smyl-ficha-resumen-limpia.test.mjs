// Resumen de la ficha limpio: alergia una sola vez, edad y sexo bajo el nombre, chip fiscal vacío fuera,
// contexto compacto cuando todo está vacío y sin hueco arriba de «Siguiente paso». Fuente + pantalla real en jsdom con datos sintéticos.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const require = createRequire(import.meta.url);
let JSDOM = null;
try { ({ JSDOM } = require(require.resolve('jsdom', { paths: [...(process.env.SMYL_JSDOM_DIR ? [resolve(process.env.SMYL_JSDOM_DIR)] : []), resolve('.')] }))); } catch { /* sin jsdom */ }
const skip = JSDOM ? false : 'Define SMYL_JSDOM_DIR (carpeta con node_modules/jsdom) para ejecutar la pantalla.';
const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const tick = () => new Promise((r) => setTimeout(r, 15));

const FUTURE = new Date(Date.now() + 5 * 86400000).toISOString();
const PAST = new Date(Date.now() - 20 * 86400000).toISOString();

async function ficha(t, o = {}) {
  const dom = new JSDOM('<!doctype html><body><section id="p-paciente-detalle"><header class="clinic-patient-heading"></header><div class="clinic-layout"></div></section></body>', { url: 'https://example.test/', runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window;
  t.after(() => w.close());
  w.HTMLElement.prototype.scrollIntoView = () => {};
  w.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  w.HTMLDialogElement.prototype.close = function () { this.open = false; };
  w.tenantId = 'clinic'; w.miRolEquipo = o.finance === false ? 'equipo' : 'dueño'; w.ir = () => {};
  w.pacienteActual = Object.assign({ id: 'p1', nombre: 'Paciente', apellido: 'Sintético', record_number: 7, telefono: '5555550100', email: 'prueba@example.test' }, o.patient || {});
  const rows = {
    smyl_patient_histories: o.history === undefined ? { tenant_id: 'clinic', patient_id: 'p1', document: { allergies_status: 'no' } } : o.history,
    smyl_appointments: o.appointments || [],
    smyl_patient_fiscal_profiles: o.fiscal || null,
    smyl_role_permissions: o.finance === false ? [{ role_id: 'r', permission_key: 'clinical.read' }, { role_id: 'r', permission_key: 'clinical.write' }] : [],
    smyl_member_roles: o.finance === false ? [{ user_id: 'u', role_id: 'r' }] : [],
  };
  const chain = (table) => {
    const v = rows[table];
    const data = v === undefined ? [] : v;
    return new Proxy({ then(done, fail) { return Promise.resolve({ data }).then(done, fail); } }, { get(target, key, api) { if (key === 'maybeSingle' || key === 'single') return () => ({ then(done) { return Promise.resolve({ data: Array.isArray(data) ? (data[0] || null) : data }).then(done); } }); return target[key] || (() => api); } });
  };
  w.sb = { auth: { getUser: async () => ({ data: { user: { id: 'u' } } }) }, from: chain, rpc: async () => ({ data: [] }) };
  w.SmylFinance = { accountSummary: async () => o.account || { due: 0, credit: 0, chargeCount: 0, overdueCount: 0, overdueAmount: 0 }, recentMovements: async () => [], account: (id) => { w.__account = id; } };
  w.SmylCareTasks = { open: (kind, id) => { w.__schedule = [kind, id]; } };
  w.eval(read('smyl-history-model.js'));
  w.eval(read('smyl-patient-360.js'));
  for (let i = 0; i < 12; i++) await tick();
  const doc = w.document;
  return { w, doc, root: doc.querySelector('.p360-root'), ov: () => doc.querySelector('[data-p360-panel="overview"]'), flags: () => doc.querySelector('[data-p360-flags]') };
}
const clean = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');

test('alergia una sola vez: la franja la muestra y «Alerta clínica» ya no la repite', { skip }, async (t) => {
  const f = await ficha(t, { history: { document: { allergy_records: [{ substance: 'Penicilina', severity: 'high' }], alerts: ['Anticoagulantes'] } } });
  const band = f.doc.querySelector('[data-p360-safety]');
  assert.equal(band.hidden, false);
  assert.match(clean(band), /Alergias: Penicilina \(grave\)/);
  const alerts = f.ov().querySelector('.p360-alerts');
  assert.ok(alerts, 'las demás alertas siguen');
  assert.match(clean(alerts), /Anticoagulantes/);
  assert.doesNotMatch(clean(alerts), /Alergia/);
  assert.doesNotMatch(clean(f.ov()), /Penicilina/, 'en el Resumen la alergia no se repite (ni en Datos clave)');
  assert.ok(![...f.ov().querySelectorAll('dt')].some((x) => x.textContent === 'Alergias'), 'sin fila Alergias con la franja con datos');
  const review = band.querySelector('[data-p360-safety-review]');
  assert.ok(review, 'la franja lleva a revisar');
  assert.match(review.textContent, /Historia clínica/);
});

test('solo alergias, sin otras alertas: la sección «Alerta clínica» no sale', { skip }, async (t) => {
  const f = await ficha(t, { history: { document: { allergy_records: [{ substance: 'Látex' }] } } });
  assert.equal(f.ov().querySelector('.p360-alerts'), null);
  assert.match(clean(f.doc.querySelector('[data-p360-safety]')), /Látex/);
});

test('franja «Sin alergias referidas» (confirmado): tampoco hay fila Alergias', { skip }, async (t) => {
  const f = await ficha(t, { history: { document: { allergies_status: 'no' } } });
  assert.match(clean(f.doc.querySelector('[data-p360-safety]')), /Sin alergias referidas/);
  assert.ok(![...f.ov().querySelectorAll('dt')].some((x) => x.textContent === 'Alergias'));
});

test('alergias sin confirmar: la franja avisa y «Datos clave» conserva la fila Alergias', { skip }, async (t) => {
  const f = await ficha(t, { history: { document: {} } });
  assert.match(clean(f.doc.querySelector('[data-p360-safety]')), /sin confirmar/);
  assert.ok([...f.ov().querySelectorAll('dt')].some((x) => x.textContent === 'Alergias'), 'se conserva la fila');
  assert.ok(f.doc.querySelector('[data-confirm-allergies]'), 'sigue el botón de confirmar');
});

test('cabecera: edad y sexo bajo el nombre, sin teléfono ni correo, y nada si no hay datos', { skip }, async (t) => {
  const born = new Date(); born.setFullYear(born.getFullYear() - 34); born.setDate(born.getDate() - 3);
  const f = await ficha(t, { patient: { fecha_nacimiento: born.toISOString().slice(0, 10), genero: 'femenino' } });
  const line = f.root.querySelector('[data-p360-demographics]');
  assert.equal(line.textContent, '34 años · Femenino');
  assert.equal(line.previousElementSibling.tagName, 'H1');
  const head = clean(f.root.querySelector('.p360-title'));
  assert.doesNotMatch(head, /5555550100|prueba@example/);
  assert.equal(f.root.querySelector('.p360-contact-line'), null);
  const only = await ficha(t, { patient: { genero: 'masculino' } });
  assert.equal(only.root.querySelector('[data-p360-demographics]').textContent, 'Masculino');
  const none = await ficha(t, {});
  assert.equal(none.root.querySelector('[data-p360-demographics]'), null);
});

test('chip fiscal: «Sin datos fiscales» no sale; «por cobrar» sí', { skip }, async (t) => {
  const f = await ficha(t, { account: { due: 1500, credit: 0, chargeCount: 1, overdueCount: 0, overdueAmount: 0 } });
  const chips = clean(f.flags());
  assert.doesNotMatch(chips, /Sin datos fiscales/);
  assert.match(chips, /por cobrar/);
  const quiet = await ficha(t, {});
  assert.equal(clean(quiet.flags()), '');
  assert.equal(quiet.flags().hidden, true);
});

test('contexto compacto cuando todo está vacío, con los mismos botones', { skip }, async (t) => {
  const f = await ficha(t, {});
  const ctx = f.ov().querySelector('.p360-context');
  assert.match(clean(ctx), /Contexto del paciente/);
  assert.equal(ctx.querySelectorAll('.p360-context-card').length, 0);
  assert.match(clean(ctx.querySelector('.p360-context-compact')), /^Sin cargos · Sin cita próxima · Primera visita/);
  ctx.querySelector('[data-p360-ctx-account]').click();
  assert.equal(f.w.__account, 'p1');
  ctx.querySelector('[data-p360-ctx-schedule]').click();
  assert.deepEqual(f.w.__schedule, ['appointment', 'p1']);
});

test('contexto compacto sin Cobros: no hay «Abrir cuenta» ni «Sin cargos»', { skip }, async (t) => {
  const f = await ficha(t, { finance: false });
  const c = f.ov().querySelector('.p360-context-compact');
  assert.ok(c);
  assert.equal(c.querySelector('[data-p360-ctx-account]'), null);
  assert.doesNotMatch(clean(c), /Sin cargos/);
  assert.ok(c.querySelector('[data-p360-ctx-schedule]'));
});

test('con datos se muestran las tres tarjetas de siempre', { skip }, async (t) => {
  for (const [label, o] of [
    ['cita próxima', { appointments: [{ id: 'a', status: 'confirmed', starts_at: FUTURE }] }],
    ['visita terminada', { appointments: [{ id: 'b', status: 'completed', starts_at: PAST }] }],
    ['saldo', { account: { due: 300, credit: 0, chargeCount: 1, overdueCount: 0, overdueAmount: 0 } }],
  ]) {
    const f = await ficha(t, o);
    assert.equal(f.ov().querySelectorAll('.p360-context-card').length, 3, label);
    assert.equal(f.ov().querySelector('.p360-context-compact'), null, label);
  }
});

test('«Resumen» pregunta «Antes de atender» y la ficha oculta la cabecera vieja', { skip }, async (t) => {
  const f = await ficha(t, {});
  assert.equal(clean(f.doc.querySelector('[data-p360-tab-question]')), 'Antes de atender');
  assert.equal(f.root.querySelector('.p360-title-clean .p360-demographics'), null);
});

test('fuente y CSS: sin hueco arriba de «Siguiente paso», márgenes reducidos y copia móvil idéntica', () => {
  const css = read('smyl-patient-360.css'), js = read('smyl-patient-360.js');
  assert.match(css, /#p-paciente-detalle:has\(\.p360-root\) \.clinic-patient-heading\{display:none\}/);
  assert.match(css, /\.p360-today-grid\{align-items:start\}/);
  assert.match(css, /\.p360-today-grid>\.p360-priority\{align-self:start;align-items:flex-start;min-height:0\}/);
  assert.match(css, /\.p360-root \.p360-summary-section\{margin-top:20px\}/);
  assert.doesNotMatch(/function renderOverview\(s\)\{.*\n.*\n/.exec(js)[0], /Alergia: /, 'el Resumen ya no arma «Alergia: …»');
  assert.doesNotMatch(js, /flags\.push\(\['muted'/);
  assert.doesNotMatch(js, /¿Qué necesito saber antes de atenderlo\?/);
  for (const f of ['smyl-patient-360.js', 'smyl-patient-360.css']) assert.equal(read(f), read('mobile/www/' + f), f + ' (la copia móvil la sincroniza quien orquesta)');
});
