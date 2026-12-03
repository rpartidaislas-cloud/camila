// Importar expediente físico: flujo completo en el navegador con servicios simulados (sin IA ni base reales). No usa datos de pacientes reales.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const root = path.resolve(__dirname, '..');
const out = path.resolve(root, '../output/patient-import');
fs.mkdirSync(out, { recursive: true });
let playwright;
try { playwright = require('playwright'); } catch (error) {
  playwright = require(path.join(process.env.SMYL_NODE_MODULES || path.join(require('node:os').homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules'), 'playwright'));
}
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const url = pathToFileURL(path.join(root, 'tests/fixtures/smyl-patient-import-preview.html')).href;
const hoja = (n) => ({ name: `hoja-${n}.png`, mimeType: 'image/png', buffer: Buffer.concat([PNG, Buffer.from(`hoja-${n}`)]) }); // bytes distintos: la pantalla rechaza hojas idénticas

async function nuevaPagina(t, viewport, antes) {
  const browser = await playwright.chromium.launch({ headless: true, channel: 'chrome' });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport });
  const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => { window.confirm = () => true; window.alert = () => {}; });
  if (antes) await page.addInitScript(antes);
  await page.goto(url);
  return { page, errors };
}
const llamadas = (page, name) => page.evaluate((n) => window.__calls.filter((c) => c.name === n), name);

test('flujo completo: subir hojas → confirmar → leer → revisar junto al original → crear paciente y guardar las hojas', { timeout: 120000 }, async (t) => {
  const { page, errors } = await nuevaPagina(t, { viewport: undefined, width: 1360, height: 900 });
  await page.getByRole('button', { name: 'Importar desde papel' }).click();
  const dialog = page.locator('.pi-dialog');
  await dialog.getByRole('heading', { name: 'Sube las hojas del expediente' }).waitFor();
  const leer = dialog.getByRole('button', { name: 'Leer con IA' });
  assert.equal(await leer.isDisabled(), true, 'sin hojas ni confirmación no se puede leer');
  await dialog.locator('input[type=file]:not([capture])').setInputFiles([hoja(1), hoja(2)]);
  await dialog.locator('.pi-file').nth(1).waitFor();
  assert.equal(await dialog.locator('.pi-file').count(), 2);
  assert.equal(await leer.isDisabled(), true, 'falta la confirmación de la clínica');
  await page.screenshot({ path: path.join(out, '1-subir-desktop.png') });
  await dialog.getByRole('checkbox', { name: /Confirmo que la clínica puede digitalizar/ }).check();
  assert.equal(await leer.isDisabled(), false);
  await leer.click();
  await dialog.getByRole('heading', { name: 'Revisa los datos' }).waitFor();

  const invoke = (await llamadas(page, 'invoke:patient-import-extract'))[0];
  assert.equal(invoke.body.clinic_attestation, true); assert.equal(invoke.body.files.length, 2);
  for (const f of invoke.body.files) { assert.equal(f.media_type, 'image/jpeg', 'la foto se reduce a JPEG antes de enviarse'); assert.ok(f.file_base64.length > 50); }

  assert.equal(await dialog.locator('input[name=nombre]').inputValue(), 'María Fernanda');
  assert.equal(await dialog.locator('input[name=fecha_nacimiento]').inputValue(), '1988-04-17');
  assert.equal(await dialog.locator('select[name=genero]').inputValue(), 'femenino');
  assert.ok(await dialog.locator('.pi-field.is-review input[name=telefono]').count(), 'el teléfono de poca confianza se marca para revisión');
  assert.match(await dialog.locator('.pi-warn').first().innerText(), /borrosa/);
  assert.equal(await dialog.locator('.pi-item').count(), 5);
  assert.equal(await dialog.getByRole('checkbox', { name: 'Incluir: Diabetes tipo 2' }).isChecked(), false, 'lo leído con poca confianza viene sin marcar');
  assert.equal(await dialog.getByRole('checkbox', { name: 'Incluir: Penicilina' }).isChecked(), true);
  assert.equal(await dialog.locator('select[name=branch_id]').inputValue(), 'b1', 'sucursal predeterminada preseleccionada');
  await page.screenshot({ path: path.join(out, '2-revision-desktop.png') });

  // La persona corrige un dato y descarta un antecedente dudoso.
  await dialog.locator('input[name=apellido]').fill('López Ruiz de Pérez');
  await dialog.getByRole('checkbox', { name: 'Incluir: Diabetes tipo 2' }).check(); // lo verificó en la hoja
  await dialog.getByRole('checkbox', { name: 'Incluir: Apendicectomía 2012' }).uncheck();
  await dialog.locator('select[name=branch_id]').selectOption('b2'); await dialog.locator('select[name=professional_id]').selectOption('p1');
  await dialog.getByRole('button', { name: 'Crear paciente y guardar expediente' }).click();
  await dialog.getByRole('heading', { name: 'Paciente creado' }).waitFor();

  const insert = (await llamadas(page, 'insert:camila_pacientes'))[0].row;
  assert.equal(insert.tenant_id, 'tenant-demo'); assert.match(insert.id, /^[0-9a-f-]{36}$/);
  assert.equal(insert.nombre, 'María Fernanda'); assert.equal(insert.apellido, 'López Ruiz de Pérez'); assert.equal(insert.telefono, '3312345678'); assert.equal(insert.fecha_nacimiento, '1988-04-17'); assert.equal(insert.genero, 'femenino'); assert.equal(insert.origen, 'otro'); assert.equal(insert.branch_id, 'b2'); assert.equal(insert.professional_id, 'p1');
  assert.deepEqual(insert.alertas_medicas, ['Alergia: Penicilina', 'Enfermedad: Diabetes tipo 2'], 'solo alergias, enfermedades y medicamentos marcados; la cirugía descartada no entra');
  assert.match(insert.notas, /IMPORTADO DE EXPEDIENTE FÍSICO/); assert.match(insert.notas, /pendiente de revisión clínica/); assert.match(insert.notas, /Endodoncia en 2019/); assert.match(insert.notas, /2019-05-03: Limpieza dental/); assert.match(insert.notas, /Contacto de emergencia: Juan López \(Esposo\) 3399887766/);
  assert.doesNotMatch(insert.notas, /Apendicectomía/, 'lo descartado no se guarda');
  const uploads = await llamadas(page, 'upload'); assert.equal(uploads.length, 2);
  for (const u of uploads) { assert.equal(u.bucket, 'smyl-clinical-files'); assert.match(u.path, new RegExp(`^tenant-demo/${insert.id}/[0-9a-f-]{36}/hoja-[12]\\.png$`)); assert.equal(u.type, 'image/png', 'se guarda el original, no la copia reducida'); }
  const registros = await llamadas(page, 'smyl_register_patient_file'); assert.equal(registros.length, 2);
  for (const r of registros) { assert.equal(r.args.p_category, 'other'); assert.equal(r.args.p_patient_id, insert.id); assert.match(r.args.p_display_name, /^Expediente físico · hoja [12]/); }
  const dom = (await llamadas(page, 'smyl_set_patient_identification'))[0]; assert.equal(dom.args.p_domicilio, 'Av. Siempre Viva 123, Zapopan'); assert.equal(dom.args.p_curp, null);
  const props = await llamadas(page, 'smyl_propose_history_change');
  assert.equal(props.length, 2, 'una propuesta por elemento marcado (Penicilina y Diabetes); la cirugía descartada no se propone');
  for (const x of props) { assert.equal(x.args.p_origin, 'ai'); assert.equal(x.args.p_source_note_id, null); assert.equal(x.args.p_patient_id, insert.id); assert.equal(x.args.p_encounter_id, null); assert.match(x.args.p_idempotency_key, /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/); }
  assert.deepEqual(props.map((x) => [x.args.p_target, x.args.p_op, x.args.p_field, x.args.p_payload]), [['history', 'add_record', 'allergy_records', { substance: 'Penicilina' }], ['history', 'add_record', 'condition_records', { name: 'Diabetes tipo 2' }]]);
  assert.equal(await page.evaluate(() => Object.values(window.__props).filter((p) => p.status !== 'proposed').length), 0, 'nada se confirma solo: todo queda en «proposed»');
  const hecho = await dialog.innerText();
  assert.match(hecho, /2 propuestas enviadas a revisión/); assert.match(hecho, /Historia clínica → «Cambios propuestos a los antecedentes»/); assert.match(hecho, /ninguna entra al historial sin esa decisión/);
  await page.screenshot({ path: path.join(out, '3-listo-desktop.png') });
  await dialog.getByRole('button', { name: 'Abrir expediente' }).click();
  assert.equal(await page.evaluate(() => window.__opened), insert.id);
  assert.deepEqual(errors, []);
});

test('sin permiso no se puede importar; y un posible duplicado obliga a decidir antes de crear', { timeout: 90000 }, async (t) => {
  let { page } = await nuevaPagina(t, { width: 1100, height: 800 }, () => { window.__perms = { 'patients.manage': true, 'clinical.write': false }; });
  await page.getByRole('button', { name: 'Importar desde papel' }).click();
  await page.locator('.pi-dialog').getByRole('heading', { name: 'Sin permiso' }).waitFor();
  assert.equal(await page.locator('.pi-dialog input[type=file]').count(), 0);

  const dup = await nuevaPagina(t, { width: 1100, height: 800 }, () => { window.__dupsAntes = true; });
  page = dup.page;
  await page.evaluate(() => { window.__extract = Object.assign({}, window.__extract, { duplicados: [{ id: 'paciente-existente', nombre: 'Maria Fernanda Lopez Ruiz', score: 6, motivos: ['mismo nombre', 'misma fecha de nacimiento'] }] }); });
  await page.getByRole('button', { name: 'Importar desde papel' }).click();
  const dialog = page.locator('.pi-dialog');
  await dialog.locator('input[type=file]:not([capture])').setInputFiles([hoja(1)]);
  await dialog.getByRole('checkbox', { name: /Confirmo que la clínica puede digitalizar/ }).check();
  await dialog.getByRole('button', { name: 'Leer con IA' }).click();
  await dialog.getByRole('heading', { name: 'Revisa los datos' }).waitFor();
  assert.match(await dialog.locator('.pi-dup').innerText(), /Posible paciente ya registrado[\s\S]*mismo nombre/);
  await dialog.getByRole('button', { name: 'Crear paciente y guardar expediente' }).click();
  assert.match(await dialog.locator('.pi-status').innerText(), /posible paciente ya registrado/i);
  assert.equal((await llamadas(page, 'insert:camila_pacientes')).length, 0, 'no se crea nada sin decidir');
  await page.screenshot({ path: path.join(out, '4-duplicado-desktop.png') });
  await dialog.getByRole('checkbox', { name: /Es otra persona/ }).check();
  await dialog.getByRole('button', { name: 'Crear paciente y guardar expediente' }).click();
  await dialog.getByRole('heading', { name: 'Paciente creado' }).waitFor();
  assert.equal((await llamadas(page, 'insert:camila_pacientes')).length, 1);
});

test('si fallan las hojas el paciente queda creado, se avisa y se puede reintentar sin duplicar al paciente; en celular no hay desborde', { timeout: 90000 }, async (t) => {
  const { page, errors } = await nuevaPagina(t, { width: 390, height: 844 });
  await page.evaluate(() => { window.__failUpload = true; });
  await page.getByRole('button', { name: 'Importar desde papel' }).click();
  const dialog = page.locator('.pi-dialog');
  await dialog.locator('input[type=file]:not([capture])').setInputFiles([hoja(1)]);
  await dialog.getByRole('checkbox', { name: /Confirmo que la clínica puede digitalizar/ }).check();
  await page.screenshot({ path: path.join(out, '5-subir-movil.png') });
  await dialog.getByRole('button', { name: 'Leer con IA' }).click();
  await dialog.getByRole('heading', { name: 'Revisa los datos' }).waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'la revisión no desborda en 390 px');
  await page.screenshot({ path: path.join(out, '6-revision-movil.png') });
  await dialog.getByRole('button', { name: 'Crear paciente y guardar expediente' }).click();
  await dialog.getByRole('heading', { name: 'Paciente creado, faltan hojas por guardar' }).waitFor();
  assert.match(await dialog.innerText(), /Storage no disponible/);
  await page.evaluate(() => { window.__failUpload = false; });
  await dialog.getByRole('button', { name: 'Reintentar hojas' }).click();
  await dialog.getByRole('heading', { name: 'Paciente creado', exact: true }).waitFor();
  assert.equal((await llamadas(page, 'insert:camila_pacientes')).length, 1, 'el reintento no vuelve a crear al paciente');
  assert.equal((await llamadas(page, 'smyl_register_patient_file')).length, 1);
  assert.deepEqual(errors, []);
});

test('formato o tamaño no permitido se rechaza con mensaje claro y no se manda nada a la IA', { timeout: 60000 }, async (t) => {
  const { page } = await nuevaPagina(t, { width: 1100, height: 800 });
  await page.getByRole('button', { name: 'Importar desde papel' }).click();
  const dialog = page.locator('.pi-dialog');
  await dialog.locator('input[type=file]:not([capture])').setInputFiles([{ name: 'nota.txt', mimeType: 'text/plain', buffer: Buffer.from('hola') }]);
  assert.match(await dialog.locator('.pi-status').innerText(), /no es JPG, PNG, WebP ni PDF/);
  assert.equal(await dialog.locator('.pi-file').count(), 0);
  assert.equal((await llamadas(page, 'invoke:patient-import-extract')).length, 0);
});

test('cerrar mientras la IA lee no deja nada a medias; un rechazo de RLS al crear se explica con claridad', { timeout: 90000 }, async (t) => {
  const { page } = await nuevaPagina(t, { width: 1100, height: 800 }, () => { window.__extractDelay = 1500; window.__insertError = { code: '42501', message: 'new row violates row-level security policy for table "camila_pacientes"' }; });
  await page.getByRole('button', { name: 'Importar desde papel' }).click();
  const dialog = page.locator('.pi-dialog');
  await dialog.locator('input[type=file]:not([capture])').setInputFiles([hoja(1)]);
  await dialog.getByRole('checkbox', { name: /Confirmo que la clínica puede digitalizar/ }).check();
  await dialog.getByRole('button', { name: 'Leer con IA' }).click();
  await dialog.getByRole('heading', { name: 'Leyendo el expediente…' }).waitFor();
  await dialog.getByRole('button', { name: 'Cerrar' }).click();
  assert.match(await dialog.locator('.pi-status').innerText(), /Espera a que termine/);
  assert.equal(await page.locator('.pi-dialog').count(), 1, 'sigue abierto');
  await dialog.getByRole('heading', { name: 'Revisa los datos' }).waitFor();
  await dialog.getByRole('button', { name: 'Crear paciente y guardar expediente' }).click();
  await dialog.locator('.pi-status[data-tone=error]').waitFor();
  assert.match(await dialog.locator('.pi-status').innerText(), /Tu rol no puede crear al paciente así[\s\S]*sucursal/);
  assert.equal((await llamadas(page, 'upload')).length, 0, 'sin paciente no se suben hojas');
  assert.equal(await dialog.getByRole('button', { name: 'Crear paciente y guardar expediente' }).isDisabled(), false, 'se puede corregir y reintentar');
});

test('si el registro de una hoja se completó pero se perdió la respuesta, el reintento lo da por bueno (idempotente)', { timeout: 90000 }, async (t) => {
  const { page } = await nuevaPagina(t, { width: 1100, height: 800 }, () => { window.__registerError = { code: '23505', message: 'duplicate key value violates unique constraint', once: true }; });
  await page.getByRole('button', { name: 'Importar desde papel' }).click();
  const dialog = page.locator('.pi-dialog');
  await dialog.locator('input[type=file]:not([capture])').setInputFiles([hoja(1)]);
  await dialog.getByRole('checkbox', { name: /Confirmo que la clínica puede digitalizar/ }).check();
  await dialog.getByRole('button', { name: 'Leer con IA' }).click();
  await dialog.getByRole('heading', { name: 'Revisa los datos' }).waitFor();
  await dialog.getByRole('button', { name: 'Crear paciente y guardar expediente' }).click();
  await dialog.getByRole('heading', { name: 'Paciente creado', exact: true }).waitFor();
});

test('resumen de lectura al revisar y resumen final de lo que se cargó y lo que faltó', { timeout: 90000 }, async (t) => {
  const { page } = await nuevaPagina(t, { width: 1280, height: 900 }, () => {
    window.__extract = { ok: true, hojas: 1, duplicados: [], extraccion: { es_expediente: true, legible: true,
      paciente: { nombre: 'Pedro', apellido: 'Salas Vega', fecha_nacimiento: '', genero: 'masculino', telefono: '3311112222', email: '', domicilio: '', ocupacion: '' },
      confianza: {}, revision: ['telefono'], contacto_emergencia: { nombre: '', telefono: '', parentesco: '' },
      antecedentes_medicos: [], antecedentes_dentales: [{ texto: 'Extracción 2018', confianza: 'alta' }], visitas: [], advertencias: [] } };
  });
  await page.getByRole('button', { name: 'Importar desde papel' }).click();
  const dialog = page.locator('.pi-dialog');
  await dialog.locator('input[type=file]:not([capture])').setInputFiles([hoja(1)]);
  await dialog.getByRole('checkbox', { name: /Confirmo que la clínica puede digitalizar/ }).check();
  await dialog.getByRole('button', { name: 'Leer con IA' }).click();
  await dialog.getByRole('heading', { name: 'Revisa los datos' }).waitFor();
  const lectura = await dialog.locator('.pi-summary').first().innerText();
  assert.match(lectura, /Resumen de lo que leyó la IA: 5 de 12 datos/);
  assert.match(lectura, /Encontró: [\s\S]*nombre[\s\S]*teléfono[\s\S]*antecedentes dentales/i);
  assert.match(lectura, /No encontró[\s\S]*fecha de nacimiento[\s\S]*correo[\s\S]*domicilio[\s\S]*contacto de emergencia[\s\S]*antecedentes médicos[\s\S]*visitas pasadas/i);
  assert.match(lectura, /Revisa con cuidado: teléfono/);
  assert.match(await dialog.locator('.pi-form').innerText(), /No se encontraron antecedentes médicos/);
  await page.screenshot({ path: path.join(out, '7-resumen-lectura.png') });
  await dialog.getByRole('button', { name: 'Crear paciente y guardar expediente' }).click();
  await dialog.getByRole('heading', { name: 'Paciente creado', exact: true }).waitFor();
  const informe = await dialog.locator('.pi-report').innerText();
  assert.match(informe, /Se cargó[\s\S]*Datos del paciente: nombre, apellidos, género, teléfono/i);
  assert.match(informe, /Archivo: 1 de 1 hoja original guardada/);
  assert.match(informe, /Faltó o quedó pendiente[\s\S]*Sin dato: [\s\S]*fecha de nacimiento[\s\S]*correo[\s\S]*antecedentes médicos/i);
  assert.match(informe, /Por hacer: que un profesional verifique la nota importada/);
  await page.screenshot({ path: path.join(out, '8-resumen-final.png') });
  assert.ok(await dialog.getByRole('button', { name: 'Copiar resumen' }).count());
});

test('subida: consejos visibles, hoja repetida rechazada, aviso de calidad y error con el código real de la función', { timeout: 90000 }, async (t) => {
  const { page } = await nuevaPagina(t, { width: 1100, height: 800 }, () => {
    window.__invokeError = { name: 'FunctionsHttpError', context: { status: 503, clone() { return this; }, json: async () => { throw new Error('no json'); }, text: async () => 'BOOT_ERROR' } };
  });
  await page.getByRole('button', { name: 'Importar desde papel' }).click();
  const dialog = page.locator('.pi-dialog');
  assert.match(await dialog.locator('.pi-tips').innerText(), /Consejos para que se lea bien[\s\S]*2 o 3 primeras hojas/);
  await dialog.locator('input[type=file]:not([capture])').setInputFiles([hoja(1)]);
  await dialog.locator('.pi-aviso').first().waitFor();
  assert.match(await dialog.locator('.pi-aviso').first().innerText(), /Aviso: resolución baja/);
  await dialog.locator('input[type=file]:not([capture])').setInputFiles([hoja(1)]);
  await dialog.locator('.pi-status[data-tone=error]').waitFor();
  assert.match(await dialog.locator('.pi-status').innerText(), /ya está entre las hojas/);
  assert.equal(await dialog.locator('.pi-file').count(), 1);
  await dialog.getByRole('checkbox', { name: /Confirmo que la clínica puede digitalizar/ }).check();
  await dialog.getByRole('button', { name: 'Leer con IA' }).click();
  await dialog.locator('.pi-status[data-tone=error]').waitFor();
  assert.match(await dialog.locator('.pi-status').innerText(), /No se pudo leer el expediente \(código 503: BOOT_ERROR\)/);
  assert.equal(await dialog.locator('.pi-file').count(), 1, 'las hojas se conservan para reintentar');
  await page.screenshot({ path: path.join(out, '9-error-codigo.png') });
});

async function revisarYGuardar(page, { conAntes } = {}) {
  await page.getByRole('button', { name: 'Importar desde papel' }).click();
  const dialog = page.locator('.pi-dialog');
  await dialog.locator('input[type=file]:not([capture])').setInputFiles([hoja(1)]);
  await dialog.getByRole('checkbox', { name: /Confirmo que la clínica puede digitalizar/ }).check();
  await dialog.getByRole('button', { name: 'Leer con IA' }).click();
  await dialog.getByRole('heading', { name: 'Revisa los datos' }).waitFor();
  return dialog;
}

test('propuestas de historia: cirugía/otro van como texto, embarazo y textos largos se quedan en la nota, y lo no marcado no se propone', { timeout: 90000 }, async (t) => {
  const { page } = await nuevaPagina(t, { width: 1100, height: 800 });
  const largo = 'Alergia a un medicamento con un nombre larguísimo '.repeat(4);
  await page.evaluate((largo) => { const e = window.__extract.extraccion; e.antecedentes_medicos = [
    { categoria: 'alergia', texto: 'Penicilina', confianza: 'alta' }, { categoria: 'medicamento', texto: 'Metformina 850 mg', confianza: 'alta' }, { categoria: 'cirugia', texto: 'Apendicectomía 2012', confianza: 'alta' },
    { categoria: 'embarazo', texto: 'Embarazo de 20 semanas', confianza: 'alta' }, { categoria: 'otro', texto: 'Fuma 5 cigarros al día', confianza: 'alta' }, { categoria: 'alergia', texto: largo, confianza: 'alta' }, { categoria: 'enfermedad', texto: 'Hipertensión', confianza: 'baja' }]; }, largo);
  const dialog = await revisarYGuardar(page);
  await dialog.getByRole('button', { name: 'Crear paciente y guardar expediente' }).click();
  await dialog.getByRole('heading', { name: 'Paciente creado', exact: true }).waitFor();
  const props = await llamadas(page, 'smyl_propose_history_change');
  assert.deepEqual(props.map((x) => [x.args.p_field, x.args.p_payload]), [
    ['allergy_records', { substance: 'Penicilina' }], ['medication_records', { name: 'Metformina 850 mg' }],
    ['other', { text: 'Cirugía previa (expediente físico): Apendicectomía 2012' }], ['other', { text: 'Otro antecedente (expediente físico): Fuma 5 cigarros al día' }]]);
  assert.ok(props.every((x) => x.args.p_origin === 'ai'));
  const texto = await dialog.innerText();
  assert.match(texto, /4 propuestas enviadas a revisión/);
  assert.match(texto, /2 datos no se pueden proponer[\s\S]*Embarazo: Embarazo de 20 semanas/);
  assert.doesNotMatch(texto, /Hipertensión/, 'lo no marcado ni se propone ni se menciona');
  const insert = (await llamadas(page, 'insert:camila_pacientes'))[0].row;
  assert.match(insert.notas, /Embarazo de 20 semanas/, 'lo que no se propone queda en la nota');
});

test('si una propuesta falla el alta sigue; se dice cuántas fallaron; reintentar no duplica (misma clave) y completa lo que faltó', { timeout: 90000 }, async (t) => {
  const { page, errors } = await nuevaPagina(t, { width: 1100, height: 800 }, () => { window.__failMed = true; });
  await page.evaluate(() => { window.__proposeFail = (args) => (window.__failMed && args.p_field === 'condition_records' ? 'No tienes permiso para proponer cambios a los antecedentes de este paciente.' : null); });
  const dialog = await revisarYGuardar(page);
  await dialog.getByRole('checkbox', { name: 'Incluir: Diabetes tipo 2' }).check();
  await dialog.getByRole('button', { name: 'Crear paciente y guardar expediente' }).click();
  await dialog.getByRole('heading', { name: 'Paciente creado', exact: true }).waitFor();
  const t1 = await dialog.innerText();
  assert.match(t1, /2 propuestas enviadas a revisión/); assert.match(t1, /1 propuesta no se pudo enviar[\s\S]*revisa esos datos en la nota/); assert.match(t1, /Enfermedad: Diabetes tipo 2 — No tienes permiso/);
  assert.equal((await llamadas(page, 'insert:camila_pacientes')).length, 1, 'el alta no se cae');
  assert.equal(await page.evaluate(() => window.__opened), null);
  await page.evaluate(() => { window.__failMed = false; });
  await dialog.getByRole('button', { name: 'Reintentar propuestas' }).click();
  await dialog.getByText(/3 propuestas enviadas a revisión/).waitFor();
  const props = await llamadas(page, 'smyl_propose_history_change');
  assert.equal(props.length, 4, 'las ya enviadas no se vuelven a mandar; solo la que falló');
  assert.equal(await page.evaluate(() => Object.keys(window.__props).length), 3, 'tres claves distintas: sin duplicados');
  const fallida = props.filter((x) => x.args.p_field === 'condition_records').map((x) => x.args.p_idempotency_key);
  assert.equal(fallida.length, 2); assert.equal(fallida[0], fallida[1], 'el reintento usa la MISMA clave');
  assert.equal((await llamadas(page, 'insert:camila_pacientes')).length, 1);
  assert.equal(await dialog.getByRole('button', { name: 'Reintentar propuestas' }).count(), 0);
  assert.deepEqual(errors, []);
});
