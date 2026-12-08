import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { assertAssetVersionAtLeast } from './helpers/asset-version.mjs';

const require = createRequire(import.meta.url);
const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const P = require('../smyl-procedure-safety.js');

test('la dosis de anestesia se calcula con el peso y respeta el máximo de cada anestésico', () => {
  // Articaína 4%: 72 mg por cartucho, 7 mg/kg, tope 500 mg. 62 kg -> máximo 434 mg.
  assert.deepEqual(P.dose('articaine', 2, 62), { level: 'ok', mg: 144, maxMg: 434, pct: 33, cartridges: 2 });
  assert.equal(P.dose('articaine', 6, 62).level, 'warn');       // 432 mg = 100% del máximo, sin pasarlo
  assert.equal(P.dose('articaine', 7, 62).level, 'over');       // 504 mg > 434 mg
  // El tope absoluto manda en pacientes pesados: 120 kg × 7 = 840 mg, pero el máximo es 500 mg.
  assert.equal(P.dose('lidocaine', 1, 120).maxMg, 500);
  // Mepivacaína: 6,6 mg/kg y tope 400 mg.
  assert.equal(P.dose('mepivacaine', 1, 50).maxMg, 330);
  assert.equal(P.dose('mepivacaine', 1, 100).maxMg, 400);
});

test('sin peso o sin anestesia no se inventa un máximo', () => {
  assert.equal(P.dose('lidocaine', 2, null).level, 'noweight');
  assert.equal(P.dose('lidocaine', 2, null).maxMg, null);
  assert.equal(P.dose('lidocaine', 2, '').level, 'noweight');
  assert.equal(P.dose('lidocaine', 2, 0).level, 'noweight');
  assert.equal(P.dose('none', 2, 60).level, 'none');
  assert.equal(P.dose('lidocaine', 0, 60).level, 'none');
  assert.equal(P.dose('lidocaine', 99, 60).cartridges, 12, 'los cartuchos se limitan a 12');
});

test('la presión arterial se valida y la sistólica debe ser mayor que la diastólica', () => {
  assert.deepEqual(P.bpFrom('128', '82'), { systolic: 128, diastolic: 82 });
  assert.equal(P.bpFrom('', ''), null);
  assert.equal(P.bpFrom('80', '90'), false);
  assert.equal(P.bpFrom('300', '80'), false);
  assert.equal(P.bpFrom('120', ''), false);
});

test('el sitio debe ser una pieza válida (permanente o temporal) o una zona de la lista', () => {
  assert.match(P.siteError(''), /pieza o elige/);
  assert.match(P.siteError('jh'), /piezas válidas/);
  assert.match(P.siteError('19'), /piezas válidas/);
  assert.match(P.siteError('49'), /piezas válidas/);
  for (const ok of ['36', '16, 17', '16-17', '16 y 17', '55', '85', 'Cuadrante inferior izquierdo', 'Boca completa']) assert.equal(P.siteError(ok), '', ok);
});

test('el aviso de presión no bloquea: avisa cuando está muy alta o muy baja', () => {
  assert.equal(P.bpAlert({ systolic: 120, diastolic: 80 }), null);
  assert.equal(P.bpAlert({ systolic: 185, diastolic: 95 }).kind, 'high');
  assert.equal(P.bpAlert({ systolic: 150, diastolic: 112 }).kind, 'high');
  assert.equal(P.bpAlert({ systolic: 80, diastolic: 43 }).kind, 'low');
  assert.equal(P.bpAlert(null), null);
});

test('cada tipo pide solo lo que corresponde: la presión es obligatoria en cirugía y, con anestesia, si el paciente es ASA II o más', () => {
  const base = { tooth: '36', siteConfirmed: true, allergiesReviewed: true };
  assert.equal(P.needsBp('none', 'IV'), false);
  assert.equal(P.needsBp('anesthesia', null), false);
  assert.equal(P.needsBp('anesthesia', 'I'), false);
  assert.equal(P.needsBp('anesthesia', 'II'), true);
  assert.equal(P.needsBp('surgery', null), true);
  // Sin anestesia: ni anestésico ni presión, aunque sea ASA IV.
  const none = P.build({ ...base, type: 'none' }, { asa: 'IV' }).value;
  assert.equal(none.type, 'none');
  assert.equal(none.anesthesia, undefined);
  // Con anestesia: exige el anestésico.
  assert.match(P.build({ ...base, type: 'anesthesia' }, { asa: 'I' }).error, /anestésico/);
  assert.match(P.build({ ...base, type: 'anesthesia', agent: 'lidocaine', cartridges: 2, weightKg: 70 }, { asa: 'II' }).error, /ASA II/);
  assert.ok(P.build({ ...base, type: 'anesthesia', agent: 'lidocaine', cartridges: 2, weightKg: 70 }, { asa: 'I' }).value);
  // Cirugía: la presión siempre; el anestésico es opcional.
  assert.match(P.build({ ...base, type: 'surgery', consentVerified: true, consentId: CONSENT }, {}).error, /cirugía/);
  assert.match(P.build({ ...base, type: 'surgery', systolic: '120', diastolic: '80' }, {}).error, /consentimiento/);
  assert.ok(P.build({ ...base, type: 'surgery', consentVerified: true, consentId: CONSENT, systolic: '120', diastolic: '80' }, {}).value);
});

const CONSENT = 'c1c1c1c1-c1c1-41c1-81c1-c1c1c1c1c1c1';
test('el bloque v3 guarda la pieza confirmada y el consentimiento vinculado; una cirugía sin id de consentimiento no se arma', () => {
  const base = { type: 'surgery', tooth: '36', siteConfirmed: true, allergiesReviewed: true, systolic: '120', diastolic: '80' };
  assert.match(P.build({ ...base, consentVerified: true }, {}).error, /consentimiento/);
  const v = P.build({ ...base, consentVerified: true, consentId: CONSENT }, {}).value;
  assert.equal(v.informed_consent_id, CONSENT);
  assert.equal(v.site.confirmed_tooth, '36');
});

test('el procedimiento exige sitio confirmado y alergias revisadas, y guarda la hora de cada paso', () => {
  const ok = { type: 'anesthesia', tooth: '36', siteConfirmed: true, siteAt: '2026-11-23T10:42:00Z', allergiesReviewed: true, consentVerified: true, systolic: '120', diastolic: '80', agent: 'lidocaine', cartridges: 2, anesthesiaAt: '2026-11-23T10:47:00Z', weightKg: 70 };
  assert.match(P.build({ ...ok, tooth: ' ' }).error, /pieza/);
  assert.match(P.build({ ...ok, siteConfirmed: false }).error, /Confirma el sitio/);
  assert.match(P.build({ ...ok, allergiesReviewed: false }).error, /alergias/);
  assert.match(P.build({ ...ok, systolic: '80', diastolic: '90' }).error, /sistólica/);
  assert.match(P.build({ ...ok, cartridges: 0 }).error, /cartuchos/);
  const built = P.build(ok, { asa: 'II' }).value;
  assert.equal(built.v, 3);
  assert.deepEqual(built.site, { tooth: '36', confirmed: true, confirmed_tooth: '36', at: '2026-11-23T10:42:00Z' });
  assert.deepEqual(built.bp, { systolic: 120, diastolic: 80 });
  assert.equal(built.anesthesia.mg, 72);
  assert.equal(built.anesthesia.max_mg, 490);
  assert.equal(built.anesthesia.at, '2026-11-23T10:47:00Z');
});

test('una dosis sobre el máximo se registra tal como fue, marcada en la nota (no se oculta ni se bloquea)', () => {
  const v = P.build({ type: 'anesthesia', tooth: '16', siteConfirmed: true, allergiesReviewed: true, agent: 'articaine', cartridges: 8, weightKg: 62 }, { asa: 'I' }).value;
  assert.equal(v.anesthesia.over_max, true);
  assert.match(P.line(v), /sobre el máximo/);
});

test('el resumen y el texto de la nota salen ya redactados', () => {
  const v = P.build({ type: 'anesthesia', tooth: '36', siteConfirmed: true, allergiesReviewed: true, consentVerified: true, systolic: '128', diastolic: '82', agent: 'articaine', cartridges: 2, weightKg: 62 }, { asa: 'II' }).value;
  assert.equal(P.line(v), 'Sitio 36 confirmado · PA 128/82 · Articaína 4% con epinefrina · 2 cartuchos (144 mg)');
  assert.equal(P.objectiveText(v), 'Procedimiento. Sitio 36 confirmado · PA 128/82 · Articaína 4% con epinefrina · 2 cartuchos (144 mg). Alergias revisadas; consentimiento informado firmado.');
  const low = P.build({ type: 'none', tooth: '21', siteConfirmed: true, allergiesReviewed: true, systolic: '80', diastolic: '43' }, {}).value;
  assert.equal(P.line(low), 'Sitio 21 confirmado · PA 80/43 (baja) · sin anestesia');
  assert.equal(low.bp.alert, 'low');
  assert.equal(P.line(P.build({ type: 'none', tooth: '21', siteConfirmed: true, allergiesReviewed: true }, {}).value), 'Sitio 21 confirmado · sin anestesia');
  assert.equal(P.line(null), '');
});

test('es una pantalla propia con tres entradas: herramientas, pestaña Consulta y etapa En tratamiento; ya no vive dentro de la nota', () => {
  const tools = read('smyl-clinical-tools.js');
  assert.match(tools, /id: 'procedure', label: 'Procedimiento'/);
  assert.match(tools, /window\.SmylProcedureSafety\?\.open\(\{tenant:s\.tenant,patient:person\.id/);
  const note = read('smyl-patient-360.js');
  assert.match(note, /data-p360-tab="visits" data-p360-clinical>Consulta<\/button>/);
  assert.match(note, /data-p360-today-card/); assert.match(read('smyl-protocol-checklist.js'), /nt-live/, 'la tarjeta de la nota (tres pasos y «Antes de firmar») lleva la marca nt-live'); assert.doesNotMatch(read('smyl-protocol-checklist.js'), /'Consulta de hoy'/, 'el rótulo «Consulta de hoy» ya no está en la tarjeta');
  assert.match(note, /data-new-procedure/);
  assert.doesNotMatch(note, /SmylProcedureSafety\.enhance|SmylProcedureSafety\.collect/, 'el formulario de la nota ya no lleva el bloque');
  assert.match(note, /if\(row&&d&&d\.procedure\)doc\.procedure=d\.procedure;/, 'un borrador que ya traía procedimiento lo conserva');
  assert.match(note, /smyl:clinical-note-created/);
  assert.match(read('smyl-case-workspace.js'), /btn\('Registrar siguiente procedimiento'/);
  const ui = read('smyl-procedure-safety.js');
  assert.match(ui, /smyl_create_procedure_note_v1/);
  assert.match(ui, /p_note_type: 'procedure'/);
  assert.match(ui, /smyl_list_informed_consents/);
  assert.match(read('smyl-patient-360.css'), /\.ps-dialog\{/);
});

test('web, móvil y PWA distribuyen la pantalla de procedimiento', () => {
  for (const file of ['app.html', 'sw.js']) {
    assertAssetVersionAtLeast(read(file), 'smyl-procedure-safety.js', 11, file);
    assertAssetVersionAtLeast(read(file), 'smyl-patient-360.js', 67, file);
    assert.match(read(file), /smyl-clinical-tools\.js\?v=2/);
  }
  assert.ok(read('app.html').indexOf('smyl-procedure-safety.js') < read('app.html').indexOf('smyl-patient-360.js'));
  assert.match(read('sw.js'), /-procedimiento-herramienta-v1(?:-|')/);
  for (const file of ['smyl-procedure-safety.js', 'smyl-patient-360.js', 'smyl-patient-360.css', 'smyl-clinical-tools.js', 'smyl-case-workspace.js', 'smyl-case-workspace.css', 'app.html', 'sw.js']) {
    assert.equal(read(`mobile/www/${file}`), read(file), `mobile/www/${file} difiere`);
  }
});

test('el odontograma de selección lee, escribe y ordena piezas FDI, y una zona no marca ninguna', () => {
  assert.deepEqual(P.parseTeeth('16, 17 y 26'), ['16', '17', '26']);
  assert.deepEqual(P.parseTeeth('Arcada superior'), []);
  assert.deepEqual(P.parseTeeth('99'), [], 'una pieza inexistente no se marca');
  assert.deepEqual(P.parseTeeth('36, 36'), ['36'], 'sin repetidas');
  assert.equal(P.formatTeeth(['26', '11', '16']), '11, 16, 26');
  assert.equal(P.toggleTooth('16, 17', '17'), '16');
  assert.equal(P.toggleTooth('16', '36'), '16, 36');
  assert.equal(P.toggleTooth('Arcada superior', '11'), '11', 'elegir una pieza reemplaza una zona escrita');
  assert.equal(P.toggleTooth('', '55'), '55', 'temporales también');
  // Todo lo que el odontograma escribe pasa la validación de sitio
  for (const t of ['11', '16, 17', '55, 65', '11, 21, 31, 41']) assert.equal(P.siteError(t), '');
  // 4 cuadrantes de 8 permanentes y de 5 temporales, sin piezas repetidas
  const count = (k) => P.QUADRANTS[k].reduce((n, q) => n + q.teeth.length, 0);
  assert.equal(count('permanent'), 32); assert.equal(count('deciduous'), 20);
  const all = [...P.QUADRANTS.permanent, ...P.QUADRANTS.deciduous].flatMap((q) => q.teeth);
  assert.equal(new Set(all).size, 52);
  assert.ok(all.every((n) => P.siteError(n) === ''));
});

test('el diálogo del procedimiento se centra y en celular es una hoja inferior a todo el ancho', () => {
  const css = read('smyl-patient-360.css');
  assert.match(css, /\.ps-dialog\{position:fixed;inset:0;margin:auto;max-width:none;/);
  assert.match(css, /@media\(max-width:600px\)\{\.ps-dialog\{width:100%;max-width:none;/);
  assert.match(css, /\.ps-tooth\{[^}]*min-height:76px/);
  assert.match(css, /\.ps-quad:nth-child\(odd\)\{border-right:2px solid/); // la cruz que separa los cuadrantes
  assert.match(read('smyl-procedure-safety.js'), /Derecha del paciente/);
});

test('se puede guardar a medias: buildDraft lista lo que falta y solo rechaza lo mal escrito', () => {
  const half = P.buildDraft({ type: 'anesthesia', tooth: '36' }, {});
  assert.equal(half.value.v, 4); assert.equal(half.value.stage, 'draft');
  assert.deepEqual(half.missing, ['confirmar el sitio con el paciente', 'revisar las alergias', 'el anestésico']);
  assert.equal(half.value.site.confirmed, false);
  assert.equal(half.value.anesthesia, undefined, 'sin anestésico no se inventa una anestesia');
  // Completo → el mismo contrato de siempre, marcado completo
  const done = P.buildDraft({ type: 'none', tooth: '36', siteConfirmed: true, allergiesReviewed: true }, {});
  assert.deepEqual(done.missing, []); assert.equal(done.value.stage, 'complete'); assert.equal(done.value.site.confirmed_tooth, '36');
  // Cirugía: presión y consentimiento; con anestesia: anestésico y cartuchos
  assert.deepEqual(P.buildDraft({ type: 'surgery', tooth: '36', siteConfirmed: true, allergiesReviewed: true }, {}).missing, ['la presión arterial', 'el consentimiento informado']);
  assert.deepEqual(P.buildDraft({ type: 'anesthesia', tooth: '36', siteConfirmed: true, allergiesReviewed: true, agent: 'articaine', cartridges: 2, weightKg: 70 }, {}).missing, []);
  // Con anestesia y ASA II o más la presión también hace falta (la misma regla de siempre); sin anestesia no
  const anest = { type: 'anesthesia', tooth: '36', siteConfirmed: true, allergiesReviewed: true, agent: 'articaine', cartridges: 2, weightKg: 70 };
  assert.deepEqual(P.buildDraft(anest, { asa: 'II' }).missing, ['la presión arterial']);
  assert.deepEqual(P.buildDraft({ type: 'none', tooth: '36', siteConfirmed: true, allergiesReviewed: true }, { asa: 'II' }).missing, []);
  // Sin pieza se guarda (falta la pieza); mal escrita no
  assert.ok(P.buildDraft({ type: 'none' }, {}).missing.includes('la pieza o zona'));
  assert.match(P.buildDraft({ type: 'none', tooth: '99' }, {}).error, /piezas válidas/);
  assert.match(P.buildDraft({ type: 'none', tooth: '36', systolic: '120' }, {}).error, /presión arterial/);
  assert.match(P.buildDraft({ type: 'none', tooth: '36', systolic: '80', diastolic: '120' }, {}).error, /presión arterial/);
});

test('missing() no inventa faltantes en bloques anteriores ni en los completos', () => {
  assert.deepEqual(P.missing({ v: 3, type: 'none' }), [], 'los bloques v2/v3 ya se validaron completos al guardarse');
  assert.deepEqual(P.missing({ v: 4, stage: 'complete', type: 'surgery' }), []);
  assert.deepEqual(P.missing(null), ['el procedimiento']);
  assert.ok(P.missing({ v: 4, stage: 'draft', type: 'none', site: { tooth: '36', confirmed: true, confirmed_tooth: '46' }, checks: { allergies_reviewed: true } }).includes('confirmar el sitio con el paciente'), 'la pieza cambió después de confirmar');
});

test('un borrador no se redacta como si estuviera verificado', () => {
  const half = P.buildDraft({ type: 'anesthesia', tooth: '36' }, {}).value;
  assert.match(P.line(half), /\(sin confirmar\)/);
  assert.match(P.line(half), /anestesia por registrar/);
  assert.match(P.objectiveText(half), /Alergias por revisar/);
  assert.doesNotMatch(P.objectiveText(half), /Alergias revisadas/);
});

test('el diálogo guarda con «Guardar», retoma notas existentes por la RPC y la ficha ofrece «Retomar»', () => {
  const js = read('smyl-procedure-safety.js'), p360 = read('smyl-patient-360.js');
  assert.match(js, /smyl_update_procedure_note/);
  assert.match(js, /data-ps-save>Guardar<\/button>/);
  assert.match(js, /p_expected_revision: note\.revision/);
  assert.match(p360, /data-resume-procedure/);
  assert.match(p360, /Falta para firmar: /);
  assert.match(p360, /!missingOf\(row\)\.length\?'<button data-sign-note/, 'no se ofrece firmar un procedimiento incompleto');
  assert.equal(read('mobile/www/smyl-procedure-safety.js'), js);
});

test('ASA: un error de lectura no se toma como «sin tratamientos»; con anestesia falla del lado seguro y exige la presión', async () => {
  const prev = globalThis.window;
  try {
    const mk = (fn) => { globalThis.window = { sb: { rpc: fn } }; };
    mk(() => Promise.resolve({ data: [{ status: 'active', asa: 'II' }], error: null })); assert.equal(await P.loadAsa('t', 'p'), 'II');
    mk(() => Promise.resolve({ data: null, error: { message: 'boom' } })); await assert.rejects(() => P.loadAsa('t', 'p'));
    let ctx = await P.loadSafetyContext('t', 'p'); assert.equal(ctx.asaError, true); assert.equal(ctx.asa, null);
    mk(() => Promise.reject(new Error('red'))); ctx = await P.loadSafetyContext('t', 'p'); assert.equal(ctx.asaError, true);
    mk(() => Promise.resolve({ data: [{ status: 'active', asa: 'I' }], error: null })); ctx = await P.loadSafetyContext('t', 'p'); assert.equal(ctx.asaError, false);
  } finally { if (prev === undefined) delete globalThis.window; else globalThis.window = prev; }
  assert.equal(P.needsBp('anesthesia', null, true), true); assert.equal(P.needsBp('anesthesia', 'I', false), false); assert.equal(P.needsBp('none', null, true), false);
  const base = { type: 'anesthesia', tooth: '36', siteConfirmed: true, allergiesReviewed: true, agent: 'articaine', cartridges: 1 };
  assert.equal(P.build(base, { asa: null, asaError: true }).error, P.ASA_ERROR_TEXT);
  assert.ok(!P.build(base, { asa: null, asaError: false }).error);
  assert.ok(!P.build(Object.assign({}, base, { systolic: 120, diastolic: 80 }), { asa: null, asaError: true }).error);
});
