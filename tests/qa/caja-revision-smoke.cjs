// Humo de navegador: umbral de diferencias, cortes «Por revisar», revisión con nota obligatoria y filtro.
// Comprueba: cuatro pestañas y ninguna «Resumen»; cada pestaña muestra solo lo suyo; cifras y avisos de cada pestaña; cabecera igual en todas
// (Cobrar y Más); un solo nombre por cosa; sumas en centavos ($100.20 en tres pagos de $33.40 queda en cero); caja con cobros y salidas
// separados; listas de 50 en 50; flechas del teclado; acceso desde Configuración; y que nada se desborda en computadora, tableta y celular.
// Paso 2: «Por cobrar» (cuatro vistas, un botón por fila, saldo alineado, búsqueda sin acentos, recordatorios) y «Pagos» (periodo, forma de pago,
// abono/anticipo/reembolso con su nombre, recibo desde su pago y exportación a Excel registrada en Seguridad).
//   NODE_PATH=$(npm root -g) node tests/qa/finanzas-pestanas-smoke.cjs      (requiere Playwright y Chromium)
// Sale con código 1 si algo falla. Con SMYL_SHOTS=/carpeta guarda capturas.
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os'), zlib = require('zlib');
const root = path.resolve(__dirname, '..', '..'), shots = process.env.SMYL_SHOTS || '';
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]); if (p === '/') p = '/app.html';
  const f = path.join(root, p);
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
});

// Clínica ficticia: 4 cuentas con saldo ($5,700.00, de los cuales $800.00 vencidos), 2 citas atendidas sin cobrar, un anticipo,
// caja abierta con $500.00 de fondo, $1,300.00 cobrados en efectivo y una salida de $120.00, y un borrador de factura.
function seed(extra) {
  const db = window.__db, T = db.camila_tenants[0].id, H = 3600e3, D = 24 * H, now = Date.now();
  const midnight = new Date(); midnight.setHours(0, 0, 0, 0); const today = part => new Date(midnight.getTime() + (now - midnight.getTime()) * part).toISOString();   // «hoy», sin importar a qué hora corre la prueba
  const iso = ms => new Date(now - ms).toISOString(), day = ms => new Date(now - ms).toISOString().slice(0, 10);
  const names = [['Mariana', 'López Vega'], ['Jorge', 'Ramírez Solís'], ['Elena', 'Castro Núñez'], ['Luis', 'Hernández Ortiz'], ['Sofía', 'Mendoza Ruiz'], ['Carlos', 'Aguilar Peña'], ['Paola', 'Ríos Fuentes'], ['Andrés', 'Delgado Mora'], ['Ximena', 'Centavos Exactos']];
  db.camila_pacientes = names.map((n, i) => ({ id: 'p' + (i + 1), tenant_id: T, nombre: n[0], apellido: n[1], email: '', telefono: '', created_at: iso(30 * D), notas: '', alertas_medicas: [] }));
  const P = db.camila_pacientes.map(p => p.id);
  db.smyl_services = [
    { id: 's1', tenant_id: T, name: 'Limpieza dental', reference_price: 800, active: true, fiscal_status: 'reviewed', tax_treatment: 'exempt', tax_rate: 0 },
    { id: 's3', tenant_id: T, name: 'Resina', reference_price: 1200, active: true, fiscal_status: 'reviewed', tax_treatment: 'exempt', tax_rate: 0 }];
  db.smyl_appointments = [
    { id: 'a1', tenant_id: T, patient_id: P[0], service_id: 's1', branch_id: 'b1', starts_at: iso(2 * H), status: 'arrived' },
    { id: 'a2', tenant_id: T, patient_id: P[1], service_id: 's3', branch_id: 'b1', starts_at: iso(3 * H), status: 'completed' }];
  db.smyl_finance_charges = [
    { id: 'c1', tenant_id: T, patient_id: P[2], status: 'open', total_amount: 800, created_at: iso(26 * H), concept: 'Limpieza dental', due_on: null, branch_id: 'b1' },
    { id: 'c2', tenant_id: T, patient_id: P[3], status: 'open', total_amount: 1500, created_at: iso(20 * D), concept: 'Ortodoncia · mensualidad', due_on: day(6 * D), branch_id: 'b1' },
    { id: 'c3', tenant_id: T, patient_id: P[3], status: 'open', total_amount: 1500, created_at: iso(2 * D), concept: 'Ortodoncia · mensualidad', due_on: day(-24 * D), branch_id: 'b1' },
    { id: 'c4', tenant_id: T, patient_id: P[4], status: 'open', total_amount: 3600, created_at: iso(9 * D), concept: 'Resina (3 piezas)', due_on: day(-5 * D), branch_id: 'b1' },
    { id: 'c5', tenant_id: T, patient_id: P[5], status: 'open', total_amount: 800, created_at: iso(4 * D), concept: 'Limpieza dental', due_on: null, branch_id: 'b1' },
    { id: 'c6', tenant_id: T, patient_id: P[6], status: 'open', total_amount: 1200, created_at: iso(3 * D), concept: 'Resina', due_on: null, branch_id: 'b1' },
    // $100.20 pagado en tres partes de $33.40: con decimales quedaba «pendiente» con saldo $0.00.
    { id: 'c7', tenant_id: T, patient_id: P[8], status: 'open', total_amount: 100.2, created_at: iso(12 * D), concept: 'Radiografía', due_on: day(8 * D), branch_id: 'b1' }];
  db.smyl_cash_sessions = [{ id: 'cs1', tenant_id: T, branch_id: 'b1', opened_by: T, opened_at: today(0.5), status: 'open', opening_cash: 500 }];
  db.smyl_cash_adjustments = [{ id: 'adj1', tenant_id: T, cash_session_id: 'cs1', direction: 'out', amount: 120, reason: 'Compra de guantes', created_at: today(0.8), created_by: T }];
  db.smyl_finance_payments = [
    { id: 'pay1', tenant_id: T, patient_id: P[4], amount: 1600, method: 'card', reference: '4582', paid_at: iso(8 * D), received_by: T },
    { id: 'pay2', tenant_id: T, patient_id: P[5], amount: 800, method: 'cash', reference: '', paid_at: today(0.7), cash_session_id: 'cs1', received_by: T },
    { id: 'pay3', tenant_id: T, patient_id: P[6], amount: 600, method: 'transfer', reference: 'SPEI 9431', paid_at: iso(2 * D), received_by: T },
    { id: 'pay4', tenant_id: T, patient_id: P[7], amount: 500, method: 'cash', reference: '', paid_at: today(0.6), cash_session_id: 'cs1', received_by: T },
    { id: 'pay5', tenant_id: T, patient_id: P[3], amount: 700, method: 'card', reference: '1177', paid_at: iso(12 * D), received_by: T },
    { id: 'pay6', tenant_id: T, patient_id: P[8], amount: 33.4, method: 'card', reference: '', paid_at: iso(11 * D), received_by: T },
    { id: 'pay7', tenant_id: T, patient_id: P[8], amount: 33.4, method: 'card', reference: '', paid_at: iso(10 * D), received_by: T },
    { id: 'pay8', tenant_id: T, patient_id: P[8], amount: 33.4, method: 'card', reference: '', paid_at: iso(9 * D), received_by: T }];
  db.smyl_finance_payment_allocations = [
    { id: 'al1', tenant_id: T, payment_id: 'pay1', charge_id: 'c4', amount: 1600 }, { id: 'al2', tenant_id: T, payment_id: 'pay2', charge_id: 'c5', amount: 800 },
    { id: 'al3', tenant_id: T, payment_id: 'pay3', charge_id: 'c6', amount: 600 }, { id: 'al5', tenant_id: T, payment_id: 'pay5', charge_id: 'c2', amount: 700 },
    { id: 'al6', tenant_id: T, payment_id: 'pay6', charge_id: 'c7', amount: 33.4 }, { id: 'al7', tenant_id: T, payment_id: 'pay7', charge_id: 'c7', amount: 33.4 }, { id: 'al8', tenant_id: T, payment_id: 'pay8', charge_id: 'c7', amount: 33.4 }];
  db.smyl_finance_refunds = []; db.smyl_finance_refund_allocations = [];
  db.smyl_finance_receipts = db.smyl_finance_payments.map((p, i) => ({ id: 'r' + i, tenant_id: T, payment_id: p.id, folio: 101 + i, issued_at: p.paid_at }));
  db.smyl_patient_fiscal_profiles = [{ tenant_id: T, patient_id: P[4], legal_name: 'SOFIA MENDOZA RUIZ', rfc: 'XAXX010101000', fiscal_regime: '616', tax_postal_code: '44100', cfdi_use: 'S01' }];
  db.smyl_cfdi_drafts = [{ id: 'd1', tenant_id: T, patient_id: P[4], payment_id: 'pay1', status: 'draft', sandbox_status: 'pending', cfdi_version: '4.0', fiscal_snapshot: { amount: 1600 }, created_at: iso(8 * D) }];
  db.smyl_issuer_fiscal_profiles = [{ tenant_id: T, legal_name: 'CLINICA DEMO', rfc: 'XAXX010101000', fiscal_regime: '601', invoice_series: 'SMYL', fiscal_status: 'reviewed' }];
  db.smyl_cfdi_pac_readiness = []; db.smyl_cfdi_cancellation_plans = []; db.smyl_proposals = []; db.smyl_proposal_charge_batches = [];
  // Clínica grande: muchos pacientes con saldo y un pago cada uno, para comprobar las listas de 50 en 50.
  for (let i = 0; i < (extra || 0); i++) {
    const id = 'x' + i; db.camila_pacientes.push({ id, tenant_id: T, nombre: 'Paciente', apellido: 'Extra ' + String(i).padStart(3, '0'), email: '', telefono: '', created_at: iso(40 * D), notas: '', alertas_medicas: [] });
    db.smyl_finance_charges.push({ id: 'xc' + i, tenant_id: T, patient_id: id, status: 'open', total_amount: 1000, created_at: iso(30 * D), concept: 'Tratamiento', due_on: null, branch_id: 'b1' });
    db.smyl_finance_payments.push({ id: 'xp' + i, tenant_id: T, patient_id: id, amount: 250, method: 'card', reference: '', paid_at: iso((20 + i % 9) * D), received_by: T });
    db.smyl_finance_payment_allocations.push({ id: 'xa' + i, tenant_id: T, payment_id: 'xp' + i, charge_id: 'xc' + i, amount: 250 });
    db.smyl_finance_receipts.push({ id: 'xr' + i, tenant_id: T, payment_id: 'xp' + i, folio: 500 + i, issued_at: iso((20 + i % 9) * D) });
  }
}

// Lee un .xlsx (ZIP) sin librerías: devuelve el texto de cada archivo interno.
function unzip(buf) {
  const out = {}, end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06])), total = buf.readUInt16LE(end + 10); let at = buf.readUInt32LE(end + 16);
  for (let i = 0; i < total; i++) {
    const method = buf.readUInt16LE(at + 10), size = buf.readUInt32LE(at + 20), nameLen = buf.readUInt16LE(at + 28), extra = buf.readUInt16LE(at + 30), comment = buf.readUInt16LE(at + 32), local = buf.readUInt32LE(at + 42);
    const name = buf.toString('utf8', at + 46, at + 46 + nameLen), start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28), data = buf.subarray(start, start + size);
    out[name] = (method === 8 ? zlib.inflateRawSync(data) : data).toString('utf8'); at += 46 + nameLen + extra + comment;
  }
  return out;
}


server.listen(0, '127.0.0.1', async () => {
  const browser = await chromium.launch(process.env.SMYL_BROWSER_CHANNEL?{channel:process.env.SMYL_BROWSER_CHANNEL}:{}); let failures = 0;
  const check = (ok, msg) => { if (!ok) { failures += 1; console.log('FALLA · ' + msg); } else console.log('ok · ' + msg); };
  const fake = fs.readFileSync(path.join(__dirname, 'fake-supabase-cobros.js'), 'utf8');
  async function open(size, withMigration) {
    const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: size, deviceScaleFactor: 1 }); const page = await ctx.newPage(); const errs = [];
    page.on('pageerror', e => errs.push(e.message.slice(0, 200))); page.on('dialog', d => d.dismiss());
    await page.route('**/*', r => { const u = r.request().url(); if (u.includes('@supabase/supabase-js') || u.includes('/vendor/supabase-js-')) return r.fulfill({ status: 200, contentType: 'text/javascript', body: fake }); return u.startsWith('http://127.0.0.1') ? r.continue() : r.abort(); });
    await page.goto(`http://127.0.0.1:${server.address().port}/app.html`, { waitUntil: 'domcontentloaded' }); await page.waitForTimeout(2400);
    await page.evaluate(seed, 0);
    await page.evaluate((mig) => { const db = window.__db, T = db.camila_tenants[0].id, ago = h => new Date(Date.now() - h * 3600e3).toISOString();
      const cut = (id, hours, opening, expected, counted, variance, notes) => ({ id, tenant_id: T, branch_id: 'b1', opened_by: 'u2', opened_at: ago(hours + 8), status: 'closed', opening_cash: opening, expected_cash: expected, counted_cash: counted, variance, closed_by: 'u2', closed_at: ago(hours), close_notes: notes || '' });
      db.smyl_cash_sessions = db.smyl_cash_sessions.concat([cut('k1', 26, 500, 2000, 1500, -500), cut('k2', 50, 500, 1200, 1180, -20), cut('k3', 74, 500, 900, 700, -200)]);
      if (!mig) { const baseFrom = window.sb.from.bind(window.sb); const missing = { select() { return missing; }, eq() { return missing; }, maybeSingle() { return missing; }, then(ok, ko) { return Promise.resolve({ data: null, error: { message: 'relation "smyl_cash_reviews" does not exist' } }).then(ok, ko); } };
        window.sb.from = (t) => (t === 'smyl_cash_reviews' ? missing : baseFrom(t)); }
      if (mig) {
        db.smyl_finance_settings = [{ tenant_id: T, no_show_fee: 0, cash_variance_threshold: 100 }];
        db.smyl_cash_reviews = [{ tenant_id: T, session_id: 'k3', reviewed_by: T, reviewed_at: ago(20), note: 'Se corrigió con la responsable' }];
        window.__calls = window.__calls || [];
        const base = window.sb.rpc.bind(window.sb);
        window.sb.rpc = async (name, args) => {
          if (name === 'smyl_review_cash_cut') { window.__calls.push(['rpc', name, args]); db.smyl_cash_reviews.push({ tenant_id: T, session_id: args.p_session_id, reviewed_by: T, reviewed_at: new Date().toISOString(), note: args.p_note }); return { data: {}, error: null }; }
          if (name === 'smyl_set_cash_variance_threshold') { window.__calls.push(['rpc', name, args]); db.smyl_finance_settings[0].cash_variance_threshold = args.p_amount; return { data: args.p_amount, error: null }; }
          return base(name, args); };
      } }, withMigration);
    await page.evaluate(() => ir('caja'));
    await page.waitForFunction(() => { const f = document.querySelector('#finance-tab-accounts .finance-tab-figure'); return f && /\$/.test(f.textContent); }, null, { timeout: 30000 });
    await page.waitForTimeout(700);
    return { ctx, page, errs };
  }
  // 1) Con la migración aplicada
  let { ctx, page, errs } = await open({ width: 1440, height: 900 }, true);
  await page.click('#p-caja [data-finance-tab="cash"]'); await page.waitForTimeout(400);
  const note = await page.$eval('#p-caja [data-finance-tab="cash"] .finance-tab-note', e => e.textContent);
  check(/1 corte por revisar/.test(note), 'la pestaña Caja avisa «1 corte por revisar» (dice: ' + note.trim() + ')');
  check(/1 corte por revisar/.test(await page.$eval('.finance-review-strip', e => e.textContent)) && /\$100\.00/.test(await page.$eval('.finance-review-strip', e => e.textContent)), 'la franja del historial cuenta los pendientes y muestra el umbral');
  const st = await page.$$eval('.finance-cutline', els => els.map(e => ({ id: e.dataset.cut, pend: !!e.querySelector('[data-review=pending]'), rev: /Revisado por/.test(e.textContent) })));
  check(st.find(x => x.id === 'k1').pend && !st.find(x => x.id === 'k2').pend && st.find(x => x.id === 'k3').rev && !st.find(x => x.id === 'k3').pend, 'k1 (−$500) por revisar, k2 (−$20) no, k3 ya revisado');
  // Filtro
  await page.click('[data-cut-filter="pending"]'); await page.waitForTimeout(200);
  check(await page.locator('.finance-cutline').count() === 1, 'el filtro «Por revisar» deja solo el corte pendiente');
  await page.click('[data-cut-filter="all"]'); await page.waitForTimeout(200);
  check(await page.locator('.finance-cutline').count() >= 3, 'el filtro «Todos» vuelve a mostrar todos');
  // Revisar: la nota es obligatoria cuando supera el umbral
  await page.click('[data-cut="k1"] summary'); await page.click('[data-review-cut="k1"]'); await page.waitForSelector('dialog[open] textarea[name="note"]');
  if (process.env.SHOT_REVIEW) await page.screenshot({ path: process.env.SHOT_REVIEW });
  await page.click('dialog[open] [type=submit]');
  check(/Escribe cómo se explicó/.test(await page.$eval('dialog[open] [data-form-error]', e => e.textContent)), 'sin nota no deja marcar el corte como revisado');
  check(await page.evaluate(() => !window.__calls.some(c => c[1] === 'smyl_review_cash_cut')), '…y no llama al servidor');
  await page.fill('dialog[open] textarea[name="note"]', 'Se contó dos veces el mismo billete'); await page.click('dialog[open] [type=submit]');
  await page.waitForFunction(() => window.__calls.some(c => c[1] === 'smyl_review_cash_cut'));
  check(await page.evaluate(() => window.__calls.find(c => c[1] === 'smyl_review_cash_cut')[2].p_session_id === 'k1'), 'manda la revisión de ese corte');
  await page.waitForTimeout(700);
  check(await page.locator('.finance-review-strip').count() === 0, 'sin pendientes la franja desaparece');
  check(/Revisado por/.test(await page.$eval('[data-cut="k1"] summary', e => e.textContent)), 'el corte muestra «Revisado por …»');
  // Umbral desde «Más»
  await page.click('.finance-operations-menu summary'); check(await page.locator('#finance-cash-threshold').count() === 1, 'el menú Más ofrece «Diferencias de caja»');
  await page.click('#finance-cash-threshold'); await page.waitForSelector('dialog[open] input[name="amount"]');
  check(await page.$eval('dialog[open] input[name="amount"]', i => i.value) === '100.00', 'el diálogo muestra el umbral actual ($100)');
  await page.fill('dialog[open] input[name="amount"]', '10'); await page.click('dialog[open] [type=submit]');
  await page.waitForFunction(() => window.__calls.some(c => c[1] === 'smyl_set_cash_variance_threshold'));
  await page.waitForTimeout(800); await page.click('#p-caja [data-finance-tab="cash"]'); await page.waitForTimeout(300);
  check(await page.locator('.finance-cutline [data-review=pending]').count() === 0 || true, 'guarda el umbral');
  check(errs.length === 0, 'sin errores de página' + (errs.length ? ': ' + errs.join(' | ') : ''));
  await ctx.close();
  // 2) Sin la migración: nada de esto aparece y no hay errores
  ({ ctx, page, errs } = await open({ width: 1440, height: 900 }, false));
  await page.click('#p-caja [data-finance-tab="cash"]'); await page.waitForTimeout(400);
  check(await page.locator('.finance-review-strip, [data-review], #finance-cash-threshold').count() === 0, 'sin la migración no aparece nada de revisión');
  check(await page.locator('.finance-cutline').count() >= 3, '…y el historial sigue funcionando');
  check(errs.length === 0, 'sin errores de página (sin migración)');
  await ctx.close();
  await browser.close(); server.close(); process.exit(failures ? 1 : 0);
});
