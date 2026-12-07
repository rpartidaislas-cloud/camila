import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (f) => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');

test('la sección se llama Finanzas en la navegación, el título y la pantalla (web y móvil)', () => {
  for (const base of ['', 'mobile/www/']) {
    assert.match(read(base + 'smyl-navigation.js'), /\['Cobros y caja', 'caja', 'cash'\]/);
    assert.match(read(base + 'smyl-professional-v3.js'), /caja:\['Cobros y caja'/);
    assert.match(read(base + 'smyl-finance.js'), /<h1>Cobros y caja<\/h1>/);
    assert.doesNotMatch(read(base + 'smyl-navigation.js'), /\['Cobros'/);
  }
});

test('Cobros ofrece «Abrir chat» sólo si el paciente tiene chat vinculado, leyendo camila_lana_handoffs', () => {
  for (const base of ['', 'mobile/www/']) {
    const f = read(base + 'smyl-finance.js');
    assert.match(f, /from\('camila_lana_handoffs'\)\.select\('patient_id,lana_conversation_id,lana_channel,updated_at'\)/);
    assert.match(f, /link=chatLinks\[id\]/);
    assert.match(f, /if\(link\)menu\.push\('<button type="button" data-chat="'\+id\+'">Abrir chat<\/button>'\)/);
    assert.match(f, /menu\.length\?'<details class="finance-row-menu"><summary aria-label="Más acciones para '\+label\+'">/);
    assert.match(f, /window\.SmylInbox\.open\(l\.conversation\)/);
    assert.match(f, /accountSummary:accountSummary,\s*contactContext:contactContext,\s*account:function\(patientId\)/);
  }
});

test('el chat muestra la tarjeta «Cuenta del paciente» sólo con finance.read y paciente vinculado, y cobra sólo con finance.manage', () => {
  for (const base of ['', 'mobile/www/']) {
    const i = read(base + 'smyl-inbox.js');
    assert.match(i, /hasPermission\('finance\.read'\) && window\.SmylFinance && typeof window\.SmylFinance\.accountSummary === 'function'/);
    assert.match(i, /Vincula al paciente para ver su saldo y cobrar desde esta conversación\./);
    // «Cobrar» vive una sola vez en la ficha, compacto dentro de Cuenta (junto al saldo), y exige finance.manage.
    assert.match(i, /hasPermission\('finance\.manage'\) && canOperate\(conversation, 'finance\.manage'\)\) \{\s+var chargeButton/);
    assert.equal(i.split('var chargeButton').length - 1, 1);
    assert.doesNotMatch(i, /actions\.push\(\{ label: key === 'record'/);
    assert.match(i, /loadAccountContext\(conversationId\);/);
  }
});

test('Cobros ya no tiene pestaña Plantillas (viven en Mensajería) y el catálogo trae las 4 plantillas de cobro, válidas', async () => {
  for (const base of ['', 'mobile/www/']) {
    const f = read(base + 'smyl-finance.js');
    assert.doesNotMatch(f, /data-finance-tab="templates"/);
    assert.doesNotMatch(f, /data-finance-panel="templates"/);
    assert.doesNotMatch(f, /T\.summary\('pagos'\)/);
    const t = read(base + 'smyl-templates.js');
    assert.match(t, /summary: summary, request: requestTemplate, requestMany: requestMany, show: showTemplates/);
    assert.match(t, /onChange: function \(fn\)/);
  }
  const catalog = (await import('../smyl-template-catalog.js')).default;
  const ids = catalog.TEMPLATES.map((x) => x.id);
  for (const id of ['estado_cuenta_v1', 'comprobante_pago_v1', 'plan_pagos_acordado_v1', 'saldo_vencido_aviso_v1']) {
    assert.ok(ids.includes(id), id);
    assert.deepEqual(catalog.validate(catalog.TEMPLATES.find((x) => x.id === id)), [], id);
    assert.equal(catalog.TEMPLATES.find((x) => x.id === id).group, 'pagos');
  }
  assert.equal(new Set(ids).size, ids.length, 'ids únicos');
  assert.ok(!ids.some((id) => /transfer|clabe/i.test(id)), 'no se piden datos bancarios por plantilla');
});

// ── Fase 2: variables de las plantillas de cobro tomadas de la cuenta (código real del chat) ──
function cobroFns(state) {
  const src = read('smyl-inbox.js');
  const a = src.indexOf("var COBRO_PLANTILLAS");
  const b = src.indexOf('async function openCobroTemplate');
  assert.ok(a > 0 && b > a, 'no se encontró el bloque de cobros');
  return new Function('state', 'availabilityClinicName', src.slice(a, b) + ';return {cobroVariables,cobroPreferidas,COBRO_PLANTILLAS};')(state, () => 'Clínica Sonríe');
}

test('plantillas de cobro: monto, vencimiento y nombre salen de la cuenta; lo que falta queda vacío para completarlo', () => {
  const conv = { id: 'c1', contact_name: 'Ana Pérez' };
  const state = { accountContext: { c1: { data: { due: 1500, nextDue: '2026-12-25', nextBalance: 500, overdueAmount: 900, overdueCount: 1, lastPaymentAmount: 700 } } }, clinical: { c1: { patient: { name: 'Ana María Pérez' } } } };
  const { cobroVariables } = cobroFns(state);
  assert.deepEqual(cobroVariables('pago_pendiente_v1', conv), ['Ana', '$1,500.00', 'Clínica Sonríe', '25 de diciembre']);
  assert.deepEqual(cobroVariables('saldo_actualizado_v1', conv), ['Ana', 'Clínica Sonríe', '$1,500.00']);
  assert.deepEqual(cobroVariables('estado_cuenta_v1', conv), ['Ana', 'Clínica Sonríe', '$1,500.00', '25 de diciembre']);
  assert.deepEqual(cobroVariables('saldo_vencido_aviso_v1', conv), ['Ana', '$900.00', 'Clínica Sonríe', '25 de diciembre']);
  assert.deepEqual(cobroVariables('plan_pagos_proximo_v1', conv), ['Ana', '$500.00', 'Clínica Sonríe', '25 de diciembre']);
  assert.deepEqual(cobroVariables('pago_recibido_v1', conv), ['Ana', '$700.00', 'Clínica Sonríe']);
  assert.deepEqual(cobroVariables('comprobante_pago_v1', conv), ['Ana', '', '$700.00', 'Clínica Sonríe']);
});

test('plantillas de cobro: sin cuenta consultada o con otra plantilla no se llena nada', () => {
  const conv = { id: 'c1', contact_name: 'Ana' };
  const { cobroVariables } = cobroFns({ accountContext: {}, clinical: {} });
  assert.equal(cobroVariables('pago_pendiente_v1', conv), null);
  const { cobroVariables: f2 } = cobroFns({ accountContext: { c1: { data: { due: 10 } } }, clinical: {} });
  assert.equal(f2('recordatorio_cita_v1', conv), null);
  assert.equal(f2('pago_pendiente_v1', conv)[0], 'Ana');
  assert.equal(f2('pago_pendiente_v1', conv)[3], '');
});

test('plantillas de cobro: la plantilla sugerida depende del estado de la cuenta', () => {
  const { cobroPreferidas } = cobroFns({});
  assert.equal(cobroPreferidas({ overdueCount: 2, due: 10 })[0], 'saldo_vencido_aviso_v1');
  assert.equal(cobroPreferidas({ overdueCount: 0, due: 10 })[0], 'pago_pendiente_v1');
  assert.equal(cobroPreferidas({ overdueCount: 0, due: 0 })[0], 'pago_recibido_v1');
});

test('el chat ofrece «Enviar por WhatsApp» sólo en WhatsApp con permiso de responder, avisa si se repite el mismo mensaje y no abre nada si no hay plantilla aprobada', () => {
  for (const base of ['', 'mobile/www/']) {
    const i = read(base + 'smyl-inbox.js');
    assert.match(i, /conversation\.channel === 'whatsapp' && !accountRule\.blocked && hasPermission\('messages\.respond'\) && canOperate\(conversation, 'messages\.respond'\)\) \{\s*var sendWhatsapp/);
    assert.match(i, /Ya enviaste este mismo mensaje el /);
    assert.match(i, /No hay una plantilla de cobro aprobada todavía/);
    assert.match(i, /async function openTemplateDialog\(preferred, preset\)/);
    assert.match(i, /cobroVariables\(template\.name, selectedConversation\(\)\)/);
  }
});

test('el resumen de cuenta expone el saldo del próximo cargo y el último pago', () => {
  const f = read('smyl-finance.js');
  const m = f.match(/function summarizeAccount\(d,today\)\{[^\n]*\n/);
  const sum = new Function(m[0] + ';return summarizeAccount;')();
  const r = sum({
    charges: [{ id: 'c1', status: 'posted', total_amount: 1000, due_on: '2026-12-01' }, { id: 'c2', status: 'posted', total_amount: 300, due_on: '2026-11-20' }],
    payments: [{ id: 'p1', amount: 50, paid_at: '2026-10-01T10:00:00Z' }, { id: 'p2', amount: 120, paid_at: '2026-11-02T10:00:00Z' }],
    allocations: [], refunds: [], refundAllocations: [],
  }, '2026-11-08');
  assert.equal(r.nextBalance, 300);
  assert.equal(r.lastPaymentAmount, 120);
});

// ── Fase 3: reglas de contacto y «Por cobrar hoy» ──
function reglasFns(state) {
  const src = read('smyl-inbox.js');
  const a = src.indexOf('function normalizeText(value)');
  const b = src.indexOf('async function setCobroPref');
  assert.ok(a > 0 && b > a, 'no se encontró el bloque de reglas');
  return new Function('state', src.slice(a, b) + ';return {cobroBlock,daysSince,outsideCollectionHours};')(state);
}

test('reglas de contacto: BAJA bloquea hasta que alguien vuelve a permitir después de ese mensaje; la preferencia manual también bloquea', () => {
  const conv = { id: 'c1' };
  const baja = { author_type: 'patient', content: ' Baja. ', created_at: '2026-11-05T10:00:00Z' };
  const { cobroBlock } = reglasFns({ accountContext: {}, messages: { c1: [baja] } });
  assert.deepEqual(cobroBlock(conv), { blocked: true, reason: 'El paciente respondió BAJA.', source: 'baja' });
  const permitido = reglasFns({ accountContext: { c1: { pref: { whatsapp_blocked: false, updated_at: '2026-11-06T09:00:00Z' } } }, messages: { c1: [baja] } }).cobroBlock(conv);
  assert.equal(permitido.blocked, false);
  const reBaja = reglasFns({ accountContext: { c1: { pref: { whatsapp_blocked: false, updated_at: '2026-11-04T09:00:00Z' } } }, messages: { c1: [baja] } }).cobroBlock(conv);
  assert.equal(reBaja.blocked, true);
  const manual = reglasFns({ accountContext: { c1: { pref: { whatsapp_blocked: true, reason: 'Lo pidió por teléfono' } } }, messages: { c1: [] } }).cobroBlock(conv);
  assert.deepEqual([manual.blocked, manual.source, manual.reason], [true, 'pref', 'Lo pidió por teléfono']);
  assert.equal(reglasFns({ accountContext: {}, messages: { c1: [{ author_type: 'patient', content: 'No me interesa la baja de precio', created_at: '2026-11-05T10:00:00Z' }] } }).cobroBlock(conv).blocked, false);
});

test('reglas de contacto: horario de cobranza 9:00 a 20:00 y días desde un envío', () => {
  const { outsideCollectionHours, daysSince } = reglasFns({});
  assert.equal(outsideCollectionHours(new Date(2026, 10, 8, 8, 59)), true);
  assert.equal(outsideCollectionHours(new Date(2026, 10, 8, 9, 0)), false);
  assert.equal(outsideCollectionHours(new Date(2026, 10, 8, 19, 59)), false);
  assert.equal(outsideCollectionHours(new Date(2026, 10, 8, 20, 0)), true);
  assert.equal(daysSince(new Date(Date.now() - 3 * 86400000 - 1000).toISOString()), 3);
  assert.equal(daysSince(null), null);
});

test('el envío de cobros revisa bloqueo, horario y tope semanal, y registra el envío sólo si salió bien', () => {
  for (const base of ['', 'mobile/www/']) {
    const i = read(base + 'smyl-inbox.js');
    assert.match(i, /var rule = cobroBlock\(conversation\);\s*if \(rule\.blocked\) \{ window\.alert\('No se envían mensajes de ' \+ \(isQuote \? 'cotización' : 'cobro'\) \+ ' a este paciente: '/);
    assert.match(i, /fuera del horario recomendado \(9:00 a 20:00\)/);
    assert.match(i, /lastDays < 7 && !window\.confirm\('Ya se envió un recordatorio de cobro/);
    assert.match(i, /if \(isCobro\) pending\.onSent = function \(\) \{ return logCobroReminder\(conversation, template\.name, key, cobroPatient\); \};/);
    // Desde #517 la confirmación vive en confirmPending: marca el envío como conciliado, corre onSent y,
    // si el registro falla, deja verificación manual en vez de darlo por hecho.
    const confirm = i.slice(i.indexOf('function confirmPending('), i.indexOf('function mergeMessages('));
    assert.match(confirm, /pending\.reconciled = true;[\s\S]*if \(typeof pending\.onSent === 'function'\) \{[\s\S]*Promise\.resolve\(pending\.onSent\(\)\)\.then\([\s\S]*\.catch\(function \(\) \{\s*stageTemplateVerification\(conversationId, pending\);/);
    // …y solo se llama después de que el servidor aceptó el envío.
    assert.match(i, /var data = await request\('POST', \{\}, payload, key, 35000\);\s*if \(epoch !== accessEpoch[^\n]*return;\s*confirmPending\(conversationId, pending\);/);
    assert.match(i, /collect: async function \(conversationId\)/);
  }
});

test('el chat no toca tablas ni el tenant: usa SmylFinance.contactContext', () => {
  // (única lectura permitida de window.tenantId: la llave de caché de la revisión de archivos del paciente, sin relación con Finanzas)
  for (const base of ['', 'mobile/www/']) assert.doesNotMatch(read(base + 'smyl-inbox.js'), /tenant_id|window\.tenantId(?!,conv\.id)|smyl_collection_(prefs|reminders)'\)/);
});

test('Finanzas: filtro «Vencidas» de Por cobrar sin envíos automáticos (cada recordatorio pasa por el chat)', () => {
  for (const base of ['', 'mobile/www/']) {
    const f = read(base + 'smyl-finance.js');
    assert.match(f, /var TABS=\[\['accounts','Por cobrar'\],\['cash','Caja'\],\['receipts','Pagos y recibos'\],\['fiscal','Facturación'\]\]/);
    assert.doesNotMatch(f, /data-finance-tab="today"/);
    assert.match(f, /data-account-filter="overdue" aria-pressed="false">Vencidas/);
    // Las vencidas son filas de la misma lista; su menú ofrece el recordatorio, que siempre se revisa en el chat antes de enviarse.
    assert.doesNotMatch(f, /finance-today|renderToday/);
    assert.match(f, /if\(late&&link&&!blocked&&link\.channel==='whatsapp'&&window\.SmylInbox&&window\.SmylInbox\.collect\)menu\.push\('<button type="button" data-remind=/);
    assert.match(f, /var item=chatLinks\[button\.dataset\.remind\];if\(item\)window\.SmylInbox\.collect\(item\.conversation\)/);
    assert.match(f, /from\('smyl_collection_reminders'\)/);
    assert.match(f, /from\('smyl_collection_prefs'\)/);
    assert.doesNotMatch(f, /smyl_log_collection_reminder/, 'el registro lo hace el chat al enviar, no Cobros');
  }
});

test('migración de cobros: sin escritura directa, funciones acotadas por permiso y sólo quien gestiona cobros desbloquea', () => {
  const mig = read('supabase/migrations/20261108100000_smyl_collection_reminders.sql');
  assert.match(mig, /revoke all on public\.smyl_collection_reminders, public\.smyl_collection_prefs from public, anon, authenticated;/);
  assert.match(mig, /grant select on public\.smyl_collection_reminders, public\.smyl_collection_prefs to authenticated;/);
  assert.doesNotMatch(mig, /grant (insert|update|delete)/i);
  assert.match(mig, /smyl_tenants_with_permission\('finance\.read'\)/);
  assert.match(mig, /smyl_has_permission\(v_tenant, 'messages\.respond'\)/);
  assert.match(mig, /elsif not public\.smyl_has_permission\(v_tenant, 'finance\.manage'\)/);
  assert.match(mig, />= 200 then/);
  const wf = read('.github/workflows/smyl-cobros-migracion.yml');
  assert.match(wf, /20261108100000/);
  assert.match(wf, /REPAIR_FLAG="--remote --yes"/);
});

test('la cuenta del paciente solo pide columnas que existen en las tablas de asignaciones (no tienen id)', () => {
  // Las asignaciones se identifican por (tenant, pago/devolución, cargo): pedirles `id` daba 42703 y la tarjeta «Saldo» decía «No disponible».
  const sql = read('supabase/migrations/20261012330000_smyl_finance.sql');
  const columnsOf = (table) => {
    const body = sql.match(new RegExp(`create table public\\.${table} \\(([\\s\\S]*?)\\n\\);`))[1];
    return new Set(body.split('\n').map((l) => l.trim()).filter((l) => l && !/^(primary|foreign|check|unique|constraint)\b/i.test(l))
      .flatMap((l) => l.split(',')).map((p) => p.trim().split(/\s+/)[0]).filter((w) => /^[a-z_]+$/.test(w)));
  };
  for (const base of ['', 'mobile/www/']) {
    const f = read(base + 'smyl-finance.js');
    for (const table of ['smyl_finance_payment_allocations', 'smyl_finance_refund_allocations']) {
      const cols = columnsOf(table);
      assert.ok(cols.has('charge_id') && cols.has('amount') && !cols.has('id'), `${table}: columnas leídas de la migración`);
      const selects = [...f.matchAll(new RegExp(`from\\('${table}'\\)\\.select\\('([a-z_,]+)'\\)`, 'g'))].map((m) => m[1].split(','));
      assert.ok(selects.length >= 1, `${table}: hay consultas`);
      for (const wanted of selects) for (const col of wanted) assert.ok(cols.has(col), `${base}${table} no tiene la columna «${col}»`);
    }
    assert.match(f, /var key=a\.payment_id\+':'\+a\.charge_id;if\(!seen\[key\]\)/, 'las asignaciones se deduplican por pago y cargo, no por un id inexistente');
  }
});
