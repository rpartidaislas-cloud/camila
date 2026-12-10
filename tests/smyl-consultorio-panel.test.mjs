// «Mi consulta de hoy»: panel de control del dentista dentro de Consultorio. Ejecuta el módulo REAL contra un Supabase simulado
// (tests/fixtures/smyl-consultorio-preview.html, datos sintéticos) y se omite solo sin Playwright o Chromium.
// Datos normales: a5 8:00 Terminada (todo listo), a1 10:00 En consulta (nota por la atención, material, próxima cita), a2 11:30 Ya llegó
// (con atención abierta, sin nota ni material ni próxima cita), a3 y a4 Confirmadas (aún no llegan). a1 y a5 son del paciente con alergia.
import test, { before, after } from 'node:test';
import { assertAssetVersionAtLeast } from './helpers/asset-version.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const fixture = pathToFileURL(path.join(root, 'tests/fixtures/smyl-consultorio-preview.html')).href;
let browser = null, motivo = '';

before(async () => {
  try {
    const { chromium } = createRequire(import.meta.url)('playwright');
    const executablePath = process.env.SMYL_CHROMIUM || undefined;
    browser = await chromium.launch(executablePath ? { executablePath } : {});
  } catch (error) { motivo = 'Playwright o Chromium no disponibles: ' + String(error.message).split('\n')[0]; }
});
after(async () => { if (browser) await browser.close(); });

async function abrir(query = '', ancho = 1366) {
  const page = await browser.newPage({ viewport: { width: ancho, height: ancho < 600 ? 844 : 768 } }), errores = [];
  page.on('pageerror', (e) => errores.push(e.message));
  await page.goto(fixture + (query ? '?' + query : ''));
  await page.waitForSelector('#p-consultorio.activa [data-co-list] .co-drow', { timeout: 8000 });
  await page.waitForFunction(() => !document.querySelector('.co-mk[data-s=loading]'), null, { timeout: 8000 });
  return { page, errores };
}
function probar(nombre, fn) { test(nombre, async (t) => { if (!browser) return t.skip(motivo); await fn(); }); }
const marcas = (page, cita) => page.$$eval('[data-co-list] [data-appt=' + cita + '] .co-mk', (n) => n.map((x) => x.dataset.mark + ':' + x.dataset.s));
const kpi = (page, clave) => page.textContent('[data-kpi=' + clave + '] b');
const filas = (page) => page.$$eval('[data-co-list] .co-drow', (n) => n.map((x) => x.dataset.appt));

// ── Contrato del código ──
test('los nombres de estado son los de la ficha (VISIT_STATUS) y el panel no arma HTML con datos', () => {
  const js = read('smyl-consultorio.js'), ficha = read('smyl-patient-360.js');
  const pares = (texto, re) => Object.fromEntries([...texto.matchAll(re)].map((m) => [m[1], m[2]]));
  const deFicha = pares(ficha.match(/var VISIT_STATUS=\{([^}]*)\}/)[1], /(\w+):'([^']+)'/g);
  const delPanel = pares(js.match(/var VISIT = \{([^}]*)\}/)[1], /(\w+): '([^']+)'/g);
  assert.deepEqual(delPanel, deFicha);
  const tablero = js.slice(js.indexOf('/* Nombres de estado'), js.indexOf('/* ── Búsqueda ── */'));
  assert.ok(tablero.length > 3000);
  assert.doesNotMatch(tablero, /innerHTML|insertAdjacentHTML|outerHTML/);
});
test('las copias móviles son idénticas y la versión sube', () => {
  for (const f of ['smyl-consultorio.js', 'smyl-consultorio.css', 'app.html', 'sw.js']) assert.equal(read(f), read('mobile/www/' + f), f);
  assertAssetVersionAtLeast(read('app.html'), 'smyl-consultorio.js', 20);
  assert.match(read('sw.js'), /-protocolo-compacto-v1-mi-consulta-hoy-v1-protocolo-servicio-cuenta-v1(?:-[a-z0-9]+)*';/);
});
test('el panel no usa migraciones nuevas: solo funciones y tablas que ya existen', () => {
  const js = read('smyl-consultorio.js');
  for (const t of ['smyl_appointments', 'smyl_encounters', 'smyl_clinical_notes', 'smyl_patient_histories']) assert.ok(js.includes("'" + t + "'"), t);
  assert.match(js, /smyl_inventory_appointment_material/);
  assert.match(read('supabase/migrations/20261211100000_smyl_inventory_costs_scope.sql'), /function public\.smyl_inventory_appointment_material\(p_appointment_ids uuid\[\]\)/);
});

// ── Pantalla real ──
probar('encabezado, cuatro números y marcas por estado: verde listo, ámbar pendiente, gris aún no aplica', async () => {
  const { page, errores } = await abrir();
  assert.equal(await page.textContent('[data-co-greeting]'), 'Mi consulta de hoy');
  assert.match(await page.textContent('[data-co-when]'), /, \d{1,2} de \w+ · Sucursal Centro$/);
  assert.deepEqual(await page.$$eval('.co-kpi', (n) => n.map((x) => x.dataset.kpi + '=' + x.querySelector('b').textContent)), ['today=4', 'done=1', 'open=1', 'material=1']);
  assert.deepEqual(await page.$$eval('.co-kpi small:not(.co-kpi-note)', (n) => n.map((x) => x.textContent)), ['Pacientes hoy', 'Atendidos', 'Consultas sin cerrar', 'Material descontado hoy']);
  assert.deepEqual(await filas(page), ['a5', 'a1', 'a2', 'a3', 'a4']);
  const listo = ['note:ok', 'material:ok', 'next:ok', 'billing:ok'], nada = ['note:pending', 'material:pending', 'next:pending', 'billing:pending'], gris = ['note:na', 'material:na', 'next:na', 'billing:na'];
  assert.deepEqual(await marcas(page, 'a5'), listo);      // Terminada: nota por cita, «Sin material» declarado, próxima cita
  assert.deepEqual(await marcas(page, 'a1'), listo);      // En consulta: nota por la atención (encounter_id), consumo vigente
  assert.deepEqual(await marcas(page, 'a2'), nada);       // Ya llegó: todo pendiente
  assert.deepEqual(await marcas(page, 'a3'), gris);       // Confirmada: aún no llegó
  assert.deepEqual(await marcas(page, 'a4'), gris);
  assert.deepEqual(await page.$$eval('[data-co-list] .co-drow-go', (n) => n.map((x) => x.textContent)), ['Abrir', 'Abrir', 'Atender', 'Atender', 'Atender']);
  assert.deepEqual(errores, []);
  await page.close();
});

probar('la marca Material acepta consumo vigente o «Sin material»; un consumo revertido no cuenta; Terminada con algo pendiente dice Cerrar', async () => {
  const { page } = await abrir();
  await page.evaluate(() => {
    window.__mat = [{ appointment_id: 'a1', live_count: 0, reversed_count: 1, declared_none: false }, { appointment_id: 'a5', live_count: 2, reversed_count: 0, declared_none: false }];
    window.__notes = []; window.__next = [];
    return window.SmylConsultorio.reload();
  });
  await page.waitForFunction(() => document.querySelector('[data-appt=a1] [data-mark=material]').dataset.s === 'pending');
  assert.deepEqual(await marcas(page, 'a1'), ['note:pending', 'material:pending', 'next:pending', 'billing:ok']);
  assert.deepEqual(await marcas(page, 'a5'), ['note:pending', 'material:ok', 'next:pending', 'billing:ok']);
  assert.equal(await page.textContent('[data-appt=a5] .co-drow-go'), 'Cerrar');
  assert.equal(await kpi(page, 'open'), '3');
  assert.equal(await kpi(page, 'material'), '1');
  await page.close();
});

probar('la alergia confirmada sale en rojo bajo el nombre con la regla de la banda de la ficha; sin dato, nada', async () => {
  const { page } = await abrir();
  assert.equal(await page.textContent('[data-appt=a1] [data-alert]'), 'Alergia: Penicilina (grave)');
  assert.equal(await page.textContent('[data-appt=a5] [data-alert]'), 'Alergia: Penicilina (grave)');
  assert.equal(await page.locator('[data-appt=a2] [data-alert]').count(), 0);   // «sin alergias referidas»
  assert.equal(await page.locator('[data-appt=a3] [data-alert]').count(), 0);   // sin historia: no se inventa nada
  assert.equal(await page.locator('[data-allergy-state]').count(), 0);          // historia leída: ninguna marca de problema
  assert.match(await page.$eval('[data-appt=a1] [data-alert]', (n) => getComputedStyle(n).color), /rgb\(255, 143, 134\)/);
  await page.close();
  for (const [param, texto, estado] of [['alg=error', 'Alergias: No se pudo cargar', 'error'], ['alg=noaccess', 'Alergias: Sin acceso', 'noaccess']]) {
    const f = await abrir(param);
    assert.equal(await f.page.locator('[data-alert]').count(), 0, param);                 // no se inventa ni se muestra una alergia
    // Citas ya iniciadas: marca neutra (nunca vacío, para que no se lea como «sin alergias»); citas que aún no llegan: nada.
    for (const cita of ['a5', 'a1', 'a2']) assert.equal(await f.page.textContent('[data-appt=' + cita + '] [data-allergy-state]'), texto, param + ' ' + cita);
    assert.equal(await f.page.getAttribute('[data-appt=a1] [data-allergy-state]', 'data-allergy-state'), estado);
    assert.equal(await f.page.locator('[data-appt=a3] [data-allergy-state]').count(), 0);
    assert.equal(await f.page.locator('[data-co-list] [data-block=hist]').count(), 1, 'el aviso sale una sola vez');
    assert.match(await f.page.textContent('[data-co-list] [data-block=hist]'), new RegExp(texto));
    assert.equal(await f.page.locator('[data-co-list] .co-drow').count(), 5);
    await f.page.click('[data-appt=a2] .co-drow-main');
    await f.page.waitForSelector('[data-co-drawer] [data-allergy-state]');
    assert.equal(await f.page.textContent('[data-co-drawer] [data-allergy-state]'), texto);
    await f.page.close();
  }
  await page.close();
});

probar('«Mis citas»: con schedule.manage hay interruptor; sin él, quien está vinculada a un profesional ve solo las suyas', async () => {
  let { page } = await abrir('pro=si');   // dueño: puede ver todas
  assert.equal(await page.textContent('[data-co-greeting]'), 'Mi consulta de hoy · Dra. Ana Soto');
  assert.equal(await page.isVisible('[data-co-mine]'), true);
  assert.equal((await filas(page)).length, 5);
  await page.click('[data-co-mine]');
  assert.deepEqual(await filas(page), ['a5', 'a1', 'a3']);
  assert.equal(await page.getAttribute('[data-co-mine]', 'aria-pressed'), 'true');
  assert.equal(await kpi(page, 'today'), '2');
  await page.click('[data-co-mine]');
  assert.equal((await filas(page)).length, 5);
  await page.close();
  ({ page } = await abrir('pro=si&rol=staff'));   // sin schedule.manage: solo las suyas y sin interruptor
  assert.deepEqual(await filas(page), ['a5', 'a1', 'a3']);
  assert.equal(await page.isVisible('[data-co-mine]'), false);
  await page.close();
  ({ page } = await abrir('rol=staff'));          // sin profesional vinculado: todas las que le deja ver la base
  assert.equal((await filas(page)).length, 5);
  assert.equal(await page.isVisible('[data-co-mine]'), false);
  await page.close();
});

probar('sin acceso dice «Sin acceso», nunca 0: material, nota y los números que dependen de ellos', async () => {
  let { page } = await abrir('mat=noaccess');
  assert.equal(await kpi(page, 'material'), 'Sin acceso');
  assert.notEqual(await kpi(page, 'material'), '0');
  assert.deepEqual(await page.$$eval('[data-co-list] [data-mark=material]', (n) => n.filter((x) => x.dataset.s !== 'na').map((x) => x.dataset.s + '|' + x.textContent)), ['noaccess|Material: Sin acceso', 'noaccess|Material: Sin acceso', 'noaccess|Material: Sin acceso']);
  assert.equal(await kpi(page, 'open'), '1');                                          // cuenta solo por la nota
  assert.equal(await page.textContent('[data-kpi=open] .co-kpi-note'), 'Solo por nota');
  assert.match(await page.textContent('[data-co-pending]'), /Material: Sin acceso/);
  await page.close();
  ({ page } = await abrir('rol=staff&mat=noaccess'));   // sin permisos clínicos ni de inventario
  assert.equal(await kpi(page, 'open'), 'Sin acceso');
  assert.equal(await kpi(page, 'material'), 'Sin acceso');
  assert.deepEqual(await marcas(page, 'a1'), ['note:noaccess', 'material:noaccess', 'next:ok', 'billing:noaccess']);
  assert.equal(await page.locator('[data-alert]').count(), 0);
  assert.equal(await page.evaluate(() => window.__log.filter((x) => x[0] === 'rpc' && x[1] === 'smyl_appointment_billing').length), 0, 'sin finance.read no se llama a la función de cuenta');
  const lecturas = await page.evaluate(() => window.__log.filter((x) => x[0] === 'lee').map((x) => x[1]));
  assert.ok(!lecturas.includes('smyl_clinical_notes') && !lecturas.includes('smyl_patient_histories') && !lecturas.includes('smyl_encounters'), 'sin clinical.read no se consulta lo clínico: ' + lecturas);
  await page.close();
  ({ page } = await abrir('nota=noaccess'));            // la base la niega aunque el navegador crea tener permiso
  assert.deepEqual(await marcas(page, 'a1'), ['note:noaccess', 'material:ok', 'next:ok', 'billing:ok']);
  await page.close();
});

probar('«Por cerrar hoy» lista lo incompleto de las citas ya atendidas, con la regla escrita', async () => {
  const { page } = await abrir();
  assert.match(await page.textContent('[data-co-pending]'), /Una consulta se cierra cuando tiene nota guardada y material registrado \(o «Sin material»\)\./);
  assert.equal(await page.textContent('[data-co-pending] h2'), 'Por cerrar hoy');
  const items = await page.$$eval('[data-co-pending] .co-prow', (n) => n.map((x) => [x.dataset.appt, x.dataset.pend, x.textContent]));
  assert.equal(items.length, 1);
  assert.equal(items[0][0], 'a2');
  assert.equal(items[0][1], 'note,material,next,billing');
  for (const t of ['María Rodríguez de la Garza', 'Sin nota', 'Sin material registrado', 'Sin próxima cita', 'Cerrar']) assert.match(items[0][2], new RegExp(t));
  // Lo que ya está completo no aparece: al registrar nota, material y próxima cita de a2 la lista queda vacía.
  await page.evaluate(() => {
    window.__notes.push({ id: 'n9', appointment_id: 'a2', encounter_id: null, status: 'signed' });
    window.__mat.push({ appointment_id: 'a2', live_count: 0, reversed_count: 0, declared_none: true });
    window.__next.push({ id: 'f2', patient_id: 'p2', starts_at: new Date(Date.now() + 5 * 864e5).toISOString(), status: 'confirmed' });
    window.__billing.find((b) => b.appointment_id === 'a2').billing_state = 'paid';
    return window.SmylConsultorio.reload();
  });
  await page.waitForFunction(() => /No hay consultas por cerrar/.test(document.querySelector('[data-co-pending]').textContent));
  assert.equal(await page.locator('[data-co-pending] .co-prow').count(), 0);
  assert.equal(await kpi(page, 'open'), '0');
  await page.close();
});

probar('una cita «Ya llegó» sin atención abierta no se cuenta como por cerrar; sin próxima cita sola no cuenta como sin cerrar', async () => {
  const { page } = await abrir();
  await page.evaluate(() => { window.__enc = window.__enc.filter((e) => e.appointment_id !== 'a2'); return window.SmylConsultorio.reload(); });
  await page.waitForFunction(() => document.querySelector('[data-co-pending]').textContent.includes('No hay consultas por cerrar'));
  assert.equal(await kpi(page, 'open'), '0');
  await page.evaluate(() => {
    window.__enc.push({ id: 'e2', appointment_id: 'a2', status: 'open' });
    window.__notes.push({ id: 'n9', appointment_id: 'a2', encounter_id: null, status: 'signed' });
    window.__mat.push({ appointment_id: 'a2', live_count: 1, reversed_count: 0, declared_none: false });
    return window.SmylConsultorio.reload();
  });
  await page.waitForFunction(() => document.querySelector('[data-appt=a2] [data-mark=note]').dataset.s === 'ok');
  assert.equal(await kpi(page, 'open'), '0');                                   // le falta solo la próxima cita
  assert.equal(await page.getAttribute('[data-co-pending] .co-prow', 'data-pend'), 'next,billing');
  await page.close();
});

probar('si un bloque falla, ese bloque dice «No se pudo cargar» y el resto sigue', async () => {
  for (const [param, marca, ok] of [['nota=error', 'note', ['material:ok', 'next:ok', 'billing:ok']], ['mat=error', 'material', ['note:ok', 'next:ok', 'billing:ok']], ['sig=error', 'next', ['note:ok', 'material:ok', 'billing:ok']], ['cta=error', 'billing', ['note:ok', 'material:ok', 'next:ok']]]) {
    const { page, errores } = await abrir(param);
    const m = await marcas(page, 'a1');
    assert.ok(m.includes(marca + ':error'), param + ' ' + m);
    for (const x of ok) assert.ok(m.includes(x), param + ' ' + m);
    assert.equal(await page.locator('[data-co-list] .co-drow').count(), 5, 'la lista sigue');
    assert.match(await page.textContent('[data-appt=a1] [data-mark=' + marca + ']'), /: No se pudo cargar$/);
    assert.equal(await page.locator('[data-co-pending] [data-block=' + marca + ']').count(), 1);
    assert.equal(await kpi(page, 'today'), '4');
    if (marca === 'note') assert.equal(await kpi(page, 'open'), 'No se pudo cargar');
    if (marca === 'material') { assert.equal(await kpi(page, 'material'), 'No se pudo cargar'); assert.equal(await kpi(page, 'open'), 'No se pudo cargar'); }
    if (marca === 'next' || marca === 'billing') { assert.equal(await kpi(page, 'open'), '1'); assert.equal(await kpi(page, 'material'), '1'); }
    assert.deepEqual(errores, []);
    await page.close();
  }
});

probar('las consultas van en tandas de 100 y en paralelo', async () => {
  const { page } = await abrir('muchas=230');
  const lotes = await page.evaluate(() => window.__lotes.slice().sort((a, b) => a - b));
  assert.deepEqual(lotes, [35, 100, 100]);   // 5 citas + 230
  await page.close();
});

probar('tocar una fila abre el panel lateral con la lista del protocolo de ese paciente; Escape lo cierra', async () => {
  const { page, errores } = await abrir();
  await page.click('[data-appt=a2] .co-drow-main');
  await page.waitForSelector('[data-co-drawer] .pc-wrap');
  const caja = await page.$eval('[data-co-drawer]', (n) => { const r = n.getBoundingClientRect(); return [r.x, r.width, r.height, innerWidth, innerHeight]; });
  assert.ok(caja[0] > 800 && caja[1] <= 461 && caja[2] === caja[4], 'a la derecha en computadora: ' + caja);
  assert.equal(await page.textContent('#co-drawer-title'), 'María Rodríguez de la Garza');
  assert.match(await page.textContent('[data-co-drawer]'), /Antes[\s\S]*Durante[\s\S]*Después[\s\S]*Para firmar/);
  assert.equal(await page.getAttribute('[data-appt=a2]', 'data-selected'), 'true');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
  await page.keyboard.press('Escape');
  assert.equal(await page.isHidden('[data-co-drawer]'), true);
  assert.equal(await page.evaluate(() => document.activeElement.closest('[data-appt]')?.dataset.appt), 'a2');   // el foco vuelve a la fila
  assert.deepEqual(errores, []);
  await page.close();
});

probar('sin permiso para registrar la consulta el panel lo dice y ofrece la ficha, sin montar la lista', async () => {
  const { page } = await abrir('rol=staff');
  await page.click('[data-appt=a2] .co-drow-main');
  await page.waitForSelector('[data-co-drawer-why]');
  assert.equal(await page.locator('[data-co-drawer] .pc-wrap').count(), 0);
  assert.match(await page.textContent('[data-co-drawer-why]'), /Tu rol no puede registrar la consulta/);
  await page.click('[data-co-drawer-ficha]');
  assert.deepEqual(await page.evaluate(() => window.__log.filter((x) => x[0] === 'verPaciente')), [['verPaciente', 'p2']]);
  await page.close();
});

probar('al guardar desde el panel se refresca la fila: la nota y el material pasan a verde', async () => {
  const { page } = await abrir();
  await page.evaluate(() => {
    window.__abiertos = [];
    window.SmylProcedureSafety.saveProcedureNote = function (o, values, flags) {
      window.__abiertos.push({ patient: o.patient, appointmentId: o.appointmentId, tenant: o.tenant, prefill: !!(values && values.type), complete: flags.complete });
      window.__notes.push({ id: 'n9', appointment_id: o.appointmentId, encounter_id: null, status: 'draft' });
      window.__mat.push({ appointment_id: o.appointmentId, live_count: 0, reversed_count: 0, declared_none: true });
      return Promise.resolve({ noteId: 'n9', revision: 1, announce: function () {} });
    };
  });
  await page.click('[data-appt=a2] .co-drow-main');
  await page.waitForSelector('[data-co-drawer] .pc-draft');
  assert.deepEqual(await marcas(page, 'a2'), ['note:pending', 'material:pending', 'next:pending', 'billing:pending']);
  assert.equal(await page.locator('[data-co-drawer] [data-step=services] .pc-accept:visible').count(), 0, 'el servicio de la cita llega elegido: no hay nada que confirmar');
  await page.click('[data-co-drawer] .pc-draft');
  const abiertos = await page.evaluate(() => window.__abiertos);
  assert.equal(abiertos.length, 1);
  assert.equal(abiertos[0].patient, 'p2'); assert.equal(abiertos[0].appointmentId, 'a2'); assert.equal(abiertos[0].tenant, '11111111-1111-4111-8111-111111111111'); assert.equal(abiertos[0].prefill, true); assert.equal(abiertos[0].complete, false, 'Guardar borrador no firma');
  await page.waitForFunction(() => document.querySelector('[data-appt=a2] [data-mark=note]').dataset.s === 'ok', null, { timeout: 5000 });
  assert.deepEqual(await marcas(page, 'a2'), ['note:ok', 'material:ok', 'next:pending', 'billing:pending']);
  assert.equal(await page.getAttribute('[data-co-pending] .co-prow', 'data-pend'), 'next,billing');
  await page.close();
});

probar('en celular las citas son tarjetas apiladas, sin scroll horizontal, con botones de 44 px y texto de 12 px o más', async () => {
  const { page, errores } = await abrir('pro=si&muchas=0', 390);
  const medir = () => page.evaluate(() => {
    const raiz = document.querySelector('[data-co-home]'), chicos = [], bajos = [];
    raiz.querySelectorAll('*').forEach((n) => {
      if (!n.offsetParent || ![...n.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim())) return;
      if (parseFloat(getComputedStyle(n).fontSize) < 12) chicos.push(n.className + ':' + n.textContent.slice(0, 20));
    });
    raiz.querySelectorAll('button').forEach((b) => { if (b.offsetParent && !b.closest('[data-co-clinical-tools]') && b.getBoundingClientRect().height < 44) bajos.push((b.className || b.textContent) + ':' + Math.round(b.getBoundingClientRect().height)); });
    const li = document.querySelector('[data-appt=a2]'), go = li.querySelector('.co-drow-go'), main = li.querySelector('.co-drow-main');
    return { chicos, bajos, sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, apilada: go.getBoundingClientRect().top >= main.getBoundingClientRect().bottom - 1, ancho: Math.round(go.getBoundingClientRect().width), liAncho: Math.round(li.getBoundingClientRect().width) };
  });
  let m = await medir();
  assert.deepEqual(m.chicos, []); assert.deepEqual(m.bajos, []);
  assert.ok(m.sw <= m.cw, 'sin scroll horizontal ' + m.sw + '>' + m.cw);
  assert.ok(m.apilada, 'el botón queda debajo de la tarjeta'); assert.ok(m.ancho > m.liAncho * 0.85, 'botón a lo ancho');
  await page.click('[data-appt=a2] .co-drow-main');
  await page.waitForSelector('[data-co-drawer] .pc-wrap');
  const hoja = await page.$eval('[data-co-drawer]', (n) => { const r = n.getBoundingClientRect(); return [r.x, r.y, r.width, r.height, innerWidth, innerHeight, document.documentElement.scrollWidth]; });
  assert.deepEqual(hoja.slice(0, 4), [0, 0, 390, 844]);                         // hoja a pantalla completa
  assert.ok(hoja[6] <= 390);
  const botones = await page.$$eval('[data-co-drawer] button', (n) => n.filter((b) => b.offsetParent).map((b) => [b.textContent.trim().slice(0, 18), Math.round(b.getBoundingClientRect().height)]).filter((x) => x[1] < 44));
  assert.deepEqual(botones.filter((x) => !/^[‹›]|Más|^$/.test(x[0])), [], 'botones del panel de 44 px o más');
  assert.deepEqual(errores, []);
  await page.close();
});

probar('paciente «Por registrar»: la fila y el panel muestran su teléfono', async () => {
  const { page } = await abrir();
  assert.match(await page.textContent('[data-appt=a4] .co-dwho small'), /\+52 3398765432/);
  await page.click('[data-appt=a4] .co-drow-main');
  await page.waitForSelector('#co-drawer-title');
  assert.match(await page.textContent('[data-co-drawer] .co-dhead small'), /\+52 3398765432 · 4:00 pm · Confirmada/);
  await page.close();
});

probar('el encabezado del recorrido usa la misma etiqueta que la lista, también en Terminada', async () => {
  const { page } = await abrir();
  await page.click('[data-appt=a5] .co-drow-go');   // Terminada sin pendientes: abre el panel; el recorrido se abre desde ahí
  await page.waitForSelector('[data-co-drawer]');
  await page.click('[data-co-drawer] .co-sec >> text=Recorrido de la visita');
  await page.waitForSelector('.co-vhead small');
  assert.match(await page.textContent('.co-vhead small'), /Terminada, 8:00 am/);
  assert.doesNotMatch(await page.textContent('.co-vhead small'), /undefined/);
  await page.close();
});

probar('inventario en el panel: material elegido, guardar, cerrar a mitad del descuento y reabrir → «Descontando…» y una sola inserción', async () => {
  const { page, errores } = await abrir();
  await page.evaluate(() => {
    window.__retardoMov = 1500;
    window.SmylProcedureSafety.saveProcedureNote = function (o) { window.__notes.push({ id: 'n9', appointment_id: o.appointmentId, encounter_id: null, status: 'draft' }); return Promise.resolve({ noteId: 'n9', revision: 1, announce: function () {} }); };
  });
  await page.click('[data-appt=a2] .co-drow-main'); await page.waitForSelector('[data-co-drawer] .pc-wrap');
  
  await page.click('[data-co-drawer] [data-stage="1"]');   // la tarjeta va por etapas: el material está en «Antes»
  await page.click('[data-co-drawer] .pc-add-mat');
  await page.click('[data-co-drawer] [aria-label="Más Resina A2"]'); await page.click('[data-co-drawer] .nt-sheet-done');   // la hoja «Material de hoy» se cierra con «Listo»
  // El descuento corre al FIRMAR (el borrador solo guarda la nota).
  await page.click('[data-co-drawer] [data-stage="2"]');
  await page.fill('[data-co-drawer] .nt-que-ta', 'Resina clase I.'); await page.click('[data-co-drawer] [data-blank="agent"]'); await page.evaluate(() => [...document.querySelectorAll('.nt-pop .nt-opt')].find((b) => b.textContent === 'Sin anestesia').click());   // lo obligatorio de la nota para poder firmar
  await page.evaluate(() => { document.querySelector('[data-co-drawer] [data-blank="site"]').click(); [...document.querySelectorAll('.nt-pop .nt-zone')].find((b) => b.textContent === 'Boca completa').click(); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
  await page.click('[data-co-drawer] [data-stage="1"]'); await page.check('[data-co-drawer] .nt-safety input[type=checkbox]');   // seguridad en «Antes» (después de elegir la zona)
  await page.click('[data-co-drawer] .pc-save'); await page.click('[data-co-drawer] .pc-sign-go');
  await page.waitForFunction(() => /Descontando el material/.test(document.querySelector('[data-co-drawer]').textContent));
  await page.click('[data-co-drawer-close]');                                  // se cierra a mitad del descuento
  assert.equal(await page.isHidden('[data-co-drawer]'), true);
  await page.click('[data-appt=a2] .co-drow-main'); await page.waitForSelector('[data-co-drawer] .pc-wrap');
  const texto = await page.textContent('[data-co-drawer]');
  assert.match(texto, /Descontando el material del inventario/, 'al reabrir sigue en curso, no vuelve a pedir guardar');
  await page.waitForFunction(() => /Material descontado/.test(document.querySelector('[data-co-drawer]').textContent), null, { timeout: 8000 });
  assert.equal(await page.evaluate(() => window.__movs.length), 1, 'una sola inserción');
  // La cita a2 ya llegó y trae su servicio (s2): la cuenta se deja una sola vez, con ese servicio.
  assert.deepEqual(await page.evaluate(() => (window.__cargos || []).map((c) => c.p_service_ids)), [['s2']]);
  assert.match(await page.textContent('[data-co-drawer]'), /Nota firmada · Material descontado · Cuenta lista \(1 servicio\)/);
  await page.waitForFunction(() => document.querySelector('[data-appt=a2] [data-mark=material]').dataset.s === 'ok', null, { timeout: 8000 });
  assert.equal(await page.evaluate(() => window.__movs.length), 1);
  assert.deepEqual(errores, []);
  await page.close();
});

const textoMarca = (page, cita, marca) => page.textContent('[data-co-list] [data-appt=' + cita + '] [data-mark=' + marca + ']');
const estadoCuenta = async (estado, cargado, cita = 'a2') => {
  const { page } = await abrir();
  await page.evaluate(([e, c, a]) => { const b = window.__billing.find((x) => x.appointment_id === a); b.billing_state = e; b.charged_amount = c; return window.SmylConsultorio.reload(); }, [estado, cargado, cita]);
  await page.waitForFunction(([e, a]) => !!document.querySelector('[data-appt=' + a + ']'), [estado, cita]);
  await page.waitForFunction(() => !document.querySelector('.co-mk[data-s=loading]'));
  return page;
};

probar('la marca Cuenta: verde con paid, no_charge, covered o due con cargo; ámbar con pending, no_show_pending o due sin cargo; gris antes de llegar', async () => {
  const casos = [['paid', 0, 'ok', 'Cuenta ✓'], ['no_charge', 0, 'ok', 'Cuenta ✓'], ['covered', 0, 'ok', 'Cuenta ✓'], ['due', 300, 'ok', 'Cuenta ✓'], ['due', 0, 'pending', 'Cuenta pendiente'], ['pending', 0, 'pending', 'Cuenta pendiente'], ['no_show_pending', 0, 'pending', 'Cuenta pendiente']];
  for (const [estado, cargado, s, texto] of casos) {
    const page = await estadoCuenta(estado, cargado);
    assert.equal(await page.getAttribute('[data-appt=a2] [data-mark=billing]', 'data-s'), s, estado + '/' + cargado);
    assert.equal(await textoMarca(page, 'a2', 'billing'), texto, estado + '/' + cargado);
    await page.close();
  }
  const { page } = await abrir();
  assert.equal(await textoMarca(page, 'a3', 'billing'), 'Cuenta –');            // aún no llega: gris
  assert.equal(await page.getAttribute('[data-appt=a3] [data-mark=billing]', 'data-s'), 'na');
  assert.deepEqual(await page.$$eval('[data-appt=a5] .co-mk', (n) => n.map((x) => x.dataset.mark)), ['note', 'material', 'next', 'billing']);
  await page.close();
});

probar('la marca Cuenta nunca muestra importes aunque la función los devuelva', async () => {
  const { page } = await abrir();
  const html = await page.evaluate(() => document.querySelector('#p-consultorio').textContent);
  assert.doesNotMatch(html, /1500|1,500|800|\$/);
  assert.match(read('smyl-consultorio.js'), /charged: Number\(x\.charged_amount \|\| 0\) > 0/);   // solo guarda si hay cargo, no el importe
  assert.doesNotMatch(read('smyl-consultorio.js'), /due_amount/);
  await page.close();
});

probar('Cuenta: 42501 dice «Sin acceso» y cualquier otro error «No se pudo cargar», nunca vacío ni cero; lo demás sigue', async () => {
  for (const [param, texto, estado] of [['cta=noaccess', 'Cuenta: Sin acceso', 'noaccess'], ['cta=error', 'Cuenta: No se pudo cargar', 'error']]) {
    const { page, errores } = await abrir(param);
    for (const cita of ['a5', 'a1', 'a2']) { assert.equal(await textoMarca(page, cita, 'billing'), texto, param); assert.equal(await page.getAttribute('[data-appt=' + cita + '] [data-mark=billing]', 'data-s'), estado); }
    assert.equal(await textoMarca(page, 'a3', 'billing'), 'Cuenta –');
    assert.deepEqual((await marcas(page, 'a1')).slice(0, 3), ['note:ok', 'material:ok', 'next:ok']);
    assert.equal(await page.locator('[data-co-pending] [data-block=billing]').count(), 1);
    assert.equal(await kpi(page, 'open'), '1');
    assert.deepEqual(errores, []);
    await page.close();
  }
});

probar('«Sin cuenta» sale en «Por cerrar» como aviso y no cambia «Consultas sin cerrar»', async () => {
  const { page } = await abrir();
  await page.evaluate(() => {   // a2 completa en nota, material y próxima cita; solo le falta la cuenta
    window.__notes.push({ id: 'n9', appointment_id: 'a2', encounter_id: null, status: 'signed' });
    window.__mat.push({ appointment_id: 'a2', live_count: 1, reversed_count: 0, declared_none: false });
    window.__next.push({ id: 'f2', patient_id: 'p2', starts_at: new Date(Date.now() + 5 * 864e5).toISOString(), status: 'confirmed' });
    return window.SmylConsultorio.reload();
  });
  await page.waitForFunction(() => document.querySelector('[data-appt=a2] [data-mark=note]').dataset.s === 'ok');
  assert.equal(await kpi(page, 'open'), '0');
  assert.equal(await page.getAttribute('[data-co-pending] .co-prow', 'data-pend'), 'billing');
  assert.match(await page.textContent('[data-co-pending] .co-prow'), /Sin cuenta/);
  await page.close();
});

probar('Cuenta se refresca al avisar que se cobró desde el panel y va en tandas de 100', async () => {
  const { page } = await abrir('muchas=230');
  assert.deepEqual(await page.evaluate(() => window.__lotesCuenta.slice().sort((a, b) => a - b)), [35, 100, 100]);
  await page.close();
  const r = await abrir();
  await r.page.evaluate(() => { const C = window.SmylProtocolChecklist, m = C.mount; C.mount = (h, c) => { window.__ctx = c; return m(h, c); }; });
  await r.page.click('[data-appt=a2] .co-drow-main'); await r.page.waitForSelector('[data-co-drawer] .pc-wrap');
  assert.equal(await r.page.getAttribute('[data-appt=a2] [data-mark=billing]', 'data-s'), 'pending');
  const antes = await r.page.evaluate(() => window.__lotesCuenta.length);
  await r.page.evaluate(() => { window.__billing.find((b) => b.appointment_id === 'a2').billing_state = 'paid'; });
  // El checklist avisa con onCharged al dejar la cuenta: se llama al mismo gancho que el panel le pasó al montarlo.
  await r.page.evaluate(() => window.__ctx.onCharged());
  await r.page.waitForFunction(() => document.querySelector('[data-appt=a2] [data-mark=billing]').dataset.s === 'ok', null, { timeout: 5000 });
  assert.ok((await r.page.evaluate(() => window.__lotesCuenta.length)) > antes);
  assert.equal(await textoMarca(r.page, 'a2', 'billing'), 'Cuenta ✓');
  await r.page.close();
});

const conCuenta = async (param, preparar) => {
  const { page } = await abrir(param);
  await page.evaluate((f) => { new Function(f)(); return window.SmylConsultorio.reload(); }, preparar);
  await page.waitForFunction(() => !document.querySelector('.co-mk[data-s=loading]'));
  return page;
};

probar('Cuenta con finance.read: una cita iniciada sin fila es «Sin acceso» (fuera del alcance de finanzas), no pendiente', async () => {
  const page = await conCuenta('fin=si&rol=staff', "window.__billing = window.__billing.filter((b) => b.appointment_id !== 'a2');");
  assert.equal(await textoMarca(page, 'a2', 'billing'), 'Cuenta: Sin acceso');
  assert.equal(await textoMarca(page, 'a5', 'billing'), 'Cuenta ✓');
  assert.equal(await page.evaluate(() => window.__log.filter((x) => x[0] === 'rpc' && x[1] === 'smyl_appointment_billing').length > 0), true);
  await page.close();
});

probar('Cuenta: «free» es verde y checked_in (que la función no devuelve) es gris', async () => {
  let page = await conCuenta('', "window.__billing.find((b) => b.appointment_id === 'a2').billing_state = 'free';");
  assert.equal(await textoMarca(page, 'a2', 'billing'), 'Cuenta ✓');
  await page.close();
  page = await conCuenta('', "window.__citasHoy.find((c) => c.id === 'a2').status = 'checked_in'; window.__billing = window.__billing.filter((b) => b.appointment_id !== 'a2');");
  assert.equal(await textoMarca(page, 'a2', 'billing'), 'Cuenta –');
  assert.equal(await page.getAttribute('[data-appt=a2] [data-mark=billing]', 'data-s'), 'na');
  assert.equal(await page.getAttribute('[data-appt=a2] [data-mark=note]', 'data-s'), 'pending');   // las otras marcas no cambian
  await page.close();
});

probar('«Sin cuenta» en «Por cerrar» solo sale con cuenta realmente pendiente, no con Sin acceso ni gris', async () => {
  let { page } = await abrir();
  assert.match(await page.getAttribute('[data-co-pending] .co-prow', 'data-pend'), /billing/);   // pendiente real
  await page.close();
  ({ page } = await abrir('cta=noaccess'));
  assert.equal(await page.getAttribute('[data-co-pending] .co-prow', 'data-pend'), 'note,material,next');
  assert.doesNotMatch(await page.textContent('[data-co-pending]'), /Sin cuenta/);
  await page.close();
  page = await conCuenta('', "window.__citasHoy.find((c) => c.id === 'a2').status = 'checked_in';");
  assert.equal(await page.getAttribute('[data-co-pending] .co-prow', 'data-pend'), 'note,material,next');
  assert.doesNotMatch(await page.textContent('[data-co-pending]'), /Sin cuenta/);
  await page.close();
  ({ page } = await abrir('fin=si&rol=staff'));
  await page.evaluate(() => { window.__billing = window.__billing.filter((b) => b.appointment_id !== 'a2'); return window.SmylConsultorio.reload(); });
  await page.waitForFunction(() => document.querySelector('[data-appt=a2] [data-mark=billing]').dataset.s === 'noaccess');
  assert.doesNotMatch(await page.textContent('[data-co-pending]'), /Sin cuenta/);
  await page.close();
});
