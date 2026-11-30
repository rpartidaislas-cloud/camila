// Humo de navegador: «Abrir mi caja» queda alineada, se fija a la sucursal elegida arriba y, viendo todas, obliga a elegir una.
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
  // scope: '' = sin sucursal elegida (todas), o el id; branches: cuántas sucursales hay
  async function open(size, scope, twoBranches) {
    const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: size, deviceScaleFactor: 1 }); const page = await ctx.newPage(); const errs = [];
    page.on('pageerror', e => errs.push(e.message.slice(0, 200))); page.on('dialog', d => d.dismiss());
    await page.route('**/*', r => { const u = r.request().url(); if (u.includes('@supabase/supabase-js') || u.includes('/vendor/supabase-js-')) return r.fulfill({ status: 200, contentType: 'text/javascript', body: fake }); return u.startsWith('http://127.0.0.1') ? r.continue() : r.abort(); });
    await page.goto(`http://127.0.0.1:${server.address().port}/app.html`, { waitUntil: 'domcontentloaded' }); await page.waitForTimeout(2400);
    await page.evaluate(seed, 0);
    await page.evaluate(([scope, two]) => { const db = window.__db, T = db.camila_tenants[0].id, ago = h => new Date(Date.now() - h * 3600e3).toISOString();
      if (two) db.smyl_branches.push({ id: 'b2', tenant_id: T, name: 'Sucursal Norte', is_default: false, active: true });
      db.smyl_cash_sessions = [{ id: 'k0', tenant_id: T, branch_id: 'b2', opened_by: T, opened_at: ago(34), status: 'closed', opening_cash: 750, expected_cash: 900, counted_cash: 900, variance: 0, closed_by: T, closed_at: ago(26), close_notes: '' },
        { id: 'k9', tenant_id: T, branch_id: 'b1', opened_by: T, opened_at: ago(60), status: 'closed', opening_cash: 300, expected_cash: 400, counted_cash: 400, variance: 0, closed_by: T, closed_at: ago(50), close_notes: '' }];
      db.smyl_cash_adjustments = []; const sc = window.SmylBranchScope; if (sc) sc.get = () => (scope === '' ? sc.ALL || 'all' : scope); window.__calls = []; }, [scope, twoBranches]);
    await page.evaluate(() => ir('caja'));
    await page.waitForFunction(() => { const f = document.querySelector('#finance-tab-accounts .finance-tab-figure'); return f && /\$/.test(f.textContent); }, null, { timeout: 30000 });
    await page.waitForTimeout(500);
    await page.click('#p-caja [data-finance-tab="cash"]'); await page.waitForTimeout(300);
    await page.click('#finance-open-cash'); await page.waitForSelector('dialog[open] input[name="opening"]');
    return { ctx, page, errs };
  }
  const geo = page => page.evaluate(() => { const f = document.querySelector('dialog[open] form'), box = el => { const r = el.getBoundingClientRect(); return { top: Math.round(r.top), h: Math.round(r.height) }; };
    const a = f.querySelector('select[name="branch"], input[type="text"][readonly]'), b = f.elements.opening, la = a.closest('label'), lb = b.closest('label');
    return { ctl: [box(a), box(b)], lab: [box(la.firstChild.nodeType === 3 ? la : la), box(lb)] , aTop: a.getBoundingClientRect().top, bTop: b.getBoundingClientRect().top, aH: a.getBoundingClientRect().height, bH: b.getBoundingClientRect().height }; });
  // 1) Viendo una sucursal en concreto (hay dos): queda fija, sin lista, y alineada
  let { ctx, page, errs } = await open({ width: 1440, height: 900 }, 'b2', true);
  check(await page.locator('dialog[open] select[name="branch"]').count() === 0, 'viendo una sucursal no hay lista para elegir otra');
  check(await page.$eval('dialog[open] input[type="text"][readonly]', i => i.value) === 'Sucursal Norte', 'muestra la sucursal fija: Sucursal Norte');
  check(await page.$eval('dialog[open] input[name="branch"]', i => i.value) === 'b2', 'manda esa sucursal al servidor');
  check(await page.$eval('dialog[open] input[name="opening"]', i => i.value) === '750', 'el fondo propuesto es el de la última caja de esa sucursal ($750)');
  check(/solo esta sucursal/.test(await page.$eval('dialog[open] form', f => f.textContent)), 'explica por qué no se puede cambiar');
  let g = await geo(page); console.log('alineación (sucursal fija):', JSON.stringify({ aTop: g.aTop, bTop: g.bTop, aH: g.aH, bH: g.bH }));
  check(Math.abs(g.aTop - g.bTop) <= 1 && Math.abs(g.aH - g.bH) <= 1, 'las dos cajas de texto quedan alineadas (misma línea y misma altura)');
  if (process.env.SHOT_OPEN1) await page.screenshot({ path: process.env.SHOT_OPEN1 });
  check(errs.length === 0, 'sin errores de página'); await ctx.close();
  // 2) Viendo todas (hay dos): hay que elegir una y no se adivina
  ({ ctx, page, errs } = await open({ width: 1440, height: 900 }, '', true));
  check(await page.locator('dialog[open] select[name="branch"]').count() === 1, 'viendo todas aparece la lista de sucursales');
  check(await page.$eval('dialog[open] select[name="branch"]', s => s.value) === '', 'no hay ninguna preelegida');
  check(await page.$eval('dialog[open] input[name="opening"]', i => i.value) === '', 'sin sucursal no se propone fondo');
  g = await geo(page); console.log('alineación (lista):', JSON.stringify({ aTop: g.aTop, bTop: g.bTop, aH: g.aH, bH: g.bH }));
  check(Math.abs(g.aTop - g.bTop) <= 1 && Math.abs(g.aH - g.bH) <= 1, 'lista y fondo quedan alineados');
  await page.click('dialog[open] form .btn-primary');
  check(/Elige la sucursal/.test(await page.$eval('dialog[open] [data-form-error]', e => e.textContent)), 'sin elegir sucursal no deja abrir');
  check(await page.evaluate(() => !window.__calls.some(c => c[1] === 'smyl_open_cash_session')), '…y no llama al servidor');
  await page.selectOption('dialog[open] select[name="branch"]', 'b1');
  check(await page.$eval('dialog[open] input[name="opening"]', i => i.value) === '300', 'al elegir Principal propone su fondo ($300)');
  await page.selectOption('dialog[open] select[name="branch"]', 'b2');
  check(await page.$eval('dialog[open] input[name="opening"]', i => i.value) === '750', 'al cambiar a Norte propone $750');
  if (process.env.SHOT_OPEN2) await page.screenshot({ path: process.env.SHOT_OPEN2 });
  await page.fill('dialog[open] input[name="opening"]', '820'); await page.selectOption('dialog[open] select[name="branch"]', 'b1');
  check(await page.$eval('dialog[open] input[name="opening"]', i => i.value) === '820', 'si ya escribiste un fondo, no se te pisa');
  await page.click('dialog[open] form .btn-primary'); await page.waitForFunction(() => window.__calls.some(c => c[1] === 'smyl_open_cash_session'));
  check(await page.evaluate(() => { const a = window.__calls.find(c => c[1] === 'smyl_open_cash_session')[2]; return a.p_branch_id === 'b1' && a.p_opening_cash === 820; }), 'abre en la sucursal elegida con el fondo escrito');
  check(errs.length === 0, 'sin errores de página'); await ctx.close();
  // 3) Una sola sucursal: queda fija
  ({ ctx, page, errs } = await open({ width: 390, height: 844 }, '', false));
  check(await page.locator('dialog[open] select[name="branch"]').count() === 0 && await page.$eval('dialog[open] input[type="text"][readonly]', i => i.value) === 'Principal', 'con una sola sucursal queda fija (Principal)');
  check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'a 390 px no desborda');
  await ctx.close();
  await browser.close(); server.close(); process.exit(failures ? 1 : 0);
});
