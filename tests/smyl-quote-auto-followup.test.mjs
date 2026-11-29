// Seguimiento automático de cotizaciones por WhatsApp: ejecuta el MISMO archivo único que se despliega (appointment-reminders),
// con una base en memoria, una LANA falsa y el cifrado real de la clave de LANA.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';

const T = '11111111-1111-4111-8111-111111111111';
const TEMPLATE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const CONVERSATION = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const PATIENT = '22222222-2222-4222-8222-222222222222';
const PROPOSAL = 'abcdef12-3456-4789-8abc-def012345678';
const LANA_BASE = 'https://lgjdzaqjrmmzyrenevfm.supabase.co/functions/v1/camila-api';
const HOUR = 3600 * 1000;
const supportsTypeScript = Boolean(process.features && process.features.typescript) || Number(process.versions.node.split('.')[0]) >= 23;

class Query {
  constructor(db, table) { this.db = db; this.table = table; this.filters = []; this.mode = 'select'; this.max = Infinity; this.chainedSelect = false; }
  select() { if (this.mode !== 'select') this.chainedSelect = true; return this; }
  update(patch) { this.mode = 'update'; this.patch = patch; return this; }
  insert(row) { this.mode = 'insert'; this.row = row; return this; }
  upsert(row, options) { this.mode = 'upsert'; this.row = row; this.conflict = options && options.onConflict; return this; }
  eq(column, value) { this.filters.push((row) => row[column] === value); return this; }
  in(column, values) { this.filters.push((row) => values.includes(row[column])); return this; }
  not(column, operator, value) { this.filters.push((row) => (operator === 'is' && value === null ? row[column] != null : true)); return this; }
  gte(column, value) { this.filters.push((row) => String(row[column]) >= String(value)); return this; }
  lte(column, value) { this.filters.push((row) => String(row[column]) <= String(value)); return this; }
  order() { return this; }
  limit(count) { this.max = count; return this; }
  maybeSingle() { this.single = true; return this; }
  then(resolve, reject) { try { resolve(this.run()); } catch (error) { reject ? reject(error) : resolve({ data: null, error: { message: String(error) } }); } }
  run() {
    const rows = this.db.tables[this.table] || (this.db.tables[this.table] = []);
    if (this.mode === 'insert') { rows.push({ ...this.row }); return { data: null, error: null }; }
    if (this.mode === 'upsert') {
      const keys = String(this.conflict || '').split(',');
      const index = rows.findIndex((row) => keys.every((key) => row[key] === this.row[key]));
      if (index === -1) rows.push({ ...this.row }); else Object.assign(rows[index], this.row);
      return { data: null, error: null };
    }
    let matched = rows.filter((row) => this.filters.every((filter) => filter(row)));
    if (this.mode === 'update') {
      matched.forEach((row) => Object.assign(row, this.patch));
      return { data: this.chainedSelect ? matched.map((row) => ({ ...row })) : null, error: null };
    }
    matched = matched.slice(0, this.max).map((row) => ({ ...row }));
    return { data: this.single ? matched[0] || null : matched, error: null };
  }
}

const iso = (ms) => new Date(ms).toISOString();

function makeWorld() {
  const world = {
    tables: {
      camila_tenants: [{ id: T, nombre: 'Dra. Torres', config: {} }],
      camila_usuarios: [],
      camila_lana_handoffs: [{ tenant_id: T, patient_id: PATIENT, lana_channel: 'whatsapp', lana_conversation_id: CONVERSATION, updated_at: iso(Date.now()) }],
      smyl_reminder_settings: [{ tenant_id: T, enabled: false, quote_enabled: true, quote_template_id: TEMPLATE, quote_template_name: 'cotizacion_seguimiento_v1',
        quote_variables: [{ source: 'patient_first_name' }, { source: 'proposal_title' }, { source: 'clinic' }], quote_since: iso(Date.now() - 30 * 24 * HOUR),
        send_window_start: '00:00:00', send_window_end: '23:59:00', require_consent: false }],
      smyl_appointment_reminders: [],
      smyl_quote_followup_messages: [],
      smyl_proposal_followups: [],
    },
    permissions: { 'owner-jwt': ['schedule.read', 'schedule.manage', 'messages.respond'] },
    lana: { calls: [], scheduled: [], nextId: 7000, templates: [{ id: TEMPLATE, name: 'cotizacion_seguimiento_v1', language: 'es_MX', category: 'UTILITY', variable_count: 3, body: 'Hola {{1}}, ¿revisaste {{2}} de {{3}}?' }] },
    addMessage(options = {}) {
      const row = { id: options.id || crypto.randomUUID(), tenant_id: T, proposal_id: PROPOSAL, proposal_revision: 2, step: options.step || 1, status: options.status || 'pending',
        scheduled_for: iso(options.dueAt || Date.now() - HOUR), attempt_count: 0, next_attempt_at: null, provider_reference: null, provider_conversation_id: null, last_error: '' };
      world.tables.smyl_quote_followup_messages.push(row);
      return row;
    },
    message: (id) => world.tables.smyl_quote_followup_messages.find((row) => row.id === id),
    patient: { nombre: 'Ana', apellido: 'López', consent: false },
  };
  return world;
}

function client(getWorld, jwt) {
  return {
    from: (table) => new Query(getWorld(), table),
    rpc: async (name, args) => {
      const world = getWorld();
      if (name === 'smyl_has_permission') return { data: (world.permissions[jwt] || []).includes(args.p_permission), error: null };
      if (name === 'smyl_claim_appointment_reminders') return { data: [], error: null };
      if (name !== 'smyl_claim_quote_followups') return { data: null, error: { message: 'rpc desconocida' } };
      const picked = world.tables.smyl_quote_followup_messages.filter((row) => row.status === 'pending' && (!row.next_attempt_at || new Date(row.next_attempt_at).getTime() <= Date.now()));
      picked.forEach((row) => { row.status = 'processing'; row.attempt_count += 1; row.next_attempt_at = null; });
      return { data: picked.map((row) => ({
        message_id: row.id, proposal_id: row.proposal_id, proposal_revision: row.proposal_revision, step: row.step, attempt_count: row.attempt_count, scheduled_for: row.scheduled_for,
        patient_id: PATIENT, patient_first_name: world.patient.nombre, patient_last_name: world.patient.apellido, proposal_title: 'Plan de ortodoncia', clinic_name: 'Clínica Dental Sonríe',
        branch_id: null, branch_timezone: 'America/Mexico_City', whatsapp_consent: world.patient.consent,
      })), error: null };
    },
    auth: { getUser: async (token) => (token === 'owner-jwt' ? { data: { user: { id: T, email: 'dra@clinica.mx' } } } : { data: { user: null }, error: { message: 'no' } }) },
  };
}

function fakeFetch(world) {
  return async (url, init = {}) => {
    const target = String(url);
    assert.ok(target.startsWith(LANA_BASE), 'solo debe hablar con LANA: ' + target);
    const pathName = target.slice(LANA_BASE.length);
    const body = init.body ? JSON.parse(init.body) : null;
    const call = { method: init.method || 'GET', path: pathName, headers: Object.fromEntries(new Headers(init.headers).entries()), body };
    world.lana.calls.push(call);
    const reply = (status, payload) => new Response(JSON.stringify(payload), { status, headers: { 'Content-Type': 'application/json' } });
    if (call.method === 'GET' && pathName === '/inbox/whatsapp/templates') return reply(200, { templates: world.lana.templates });
    if (call.method === 'POST' && /^\/inbox\/conversations\/[^/]+\/scheduled$/.test(pathName)) {
      const item = { id: world.lana.nextId += 1, status: 'pendiente', send_at: body.send_at, type: body.type };
      world.lana.scheduled.push(item);
      return reply(201, { scheduled: item });
    }
    if (call.method === 'GET' && /\/scheduled$/.test(pathName)) return reply(200, { scheduled: world.lana.scheduled });
    if (call.method === 'POST' && /\/scheduled\/\d+\/cancel$/.test(pathName)) {
      const item = world.lana.scheduled.find((entry) => pathName.includes('/' + entry.id + '/'));
      if (!item) return reply(404, { error: 'No existe' });
      item.status = 'cancelado';
      return reply(200, { scheduled: item });
    }
    return reply(404, { error: 'ruta no simulada: ' + pathName });
  };
}

let handler = null; let world = null; let loadError = null;
async function load() {
  if (handler || loadError) return;
  try {
    const key = crypto.randomBytes(32), iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const encrypted = Buffer.concat([cipher.update('clave-de-lana-de-prueba', 'utf8'), cipher.final(), cipher.getAuthTag()]);
    globalThis.__lanaConfig = { api_key_ciphertext: encrypted.toString('base64'), api_key_iv: iv.toString('base64'), estado: 'conectada' };
    const env = { SUPABASE_URL: 'http://db.test', SUPABASE_SERVICE_ROLE_KEY: 'service', SUPABASE_ANON_KEY: 'anon', SMYL_LANA_ENCRYPTION_KEY: key.toString('base64'), SMYL_REMINDERS_CRON_SECRET: 'x'.repeat(40) };
    globalThis.Deno = { env: { get: (name) => env[name] }, serve: (fn) => { handler = fn; } };
    const source = fs.readFileSync(new URL('../docs/bundles/appointment-reminders.single-file.ts', import.meta.url), 'utf8')
      .replace('import { createClient } from "npm:@supabase/supabase-js@2";', 'const createClient = globalThis.__createClient;');
    globalThis.__createClient = (_url, _key, options) => {
      const authorization = options && options.global && options.global.headers && options.global.headers.Authorization;
      return client(() => world, authorization ? authorization.replace(/^Bearer\s+/i, '') : 'service');
    };
    const file = path.join(os.tmpdir(), 'quote-followup-' + process.pid + '.mts');
    fs.writeFileSync(file, source);
    await import(pathToFileURL(file).href);
    fs.rmSync(file, { force: true });
  } catch (error) { loadError = error; }
}
function reset() {
  world = makeWorld();
  world.tables.camila_tenants[0].config = { consultorio: 'Clínica Dental Sonríe', integraciones: { lana: globalThis.__lanaConfig } };
  globalThis.fetch = fakeFetch(world);
}
async function scenario(t, fn) {
  await load();
  if (loadError) { if (!supportsTypeScript) { t.skip('Esta versión de Node no ejecuta TypeScript directamente.'); return; } throw loadError; }
  reset();
  await fn();
}
const post = (body) => handler(new Request('http://fn/', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer owner-jwt' }, body: JSON.stringify(body) }));
const dispatch = async () => (await (await post({ action: 'dispatch', force: true })).json());
const scheduledCalls = () => world.lana.calls.filter((call) => call.method === 'POST' && /\/scheduled$/.test(call.path));

test('programa el seguimiento en LANA con la plantilla y los datos de la cotización', async (t) => scenario(t, async () => {
  const message = world.addMessage();
  const result = await dispatch();
  assert.equal(result.summary.scheduled, 1);
  const [call] = scheduledCalls();
  assert.equal(call.path, '/inbox/conversations/' + CONVERSATION + '/scheduled');
  assert.equal(call.headers['idempotency-key'], message.id);
  assert.equal(call.body.type, 'template');
  assert.equal(call.body.template_id, TEMPLATE);
  assert.deepEqual(call.body.template_variables, ['Ana', 'Plan de ortodoncia', 'Clínica Dental Sonríe']);
  assert.equal(world.message(message.id).status, 'processing');
  assert.ok(world.message(message.id).provider_reference);
}));

test('al salir el mensaje el escalón queda registrado como seguimiento por WhatsApp, una sola vez', async (t) => scenario(t, async () => {
  const message = world.addMessage();
  await dispatch();
  assert.equal(world.tables.smyl_proposal_followups.length, 0, 'todavía no salió');
  world.lana.scheduled[0].status = 'enviado';
  world.lana.scheduled[0].sent_at = iso(Date.now());
  await dispatch();
  assert.equal(world.message(message.id).status, 'sent');
  assert.equal(world.tables.smyl_proposal_followups.length, 1);
  assert.equal(world.tables.smyl_proposal_followups[0].channel, 'whatsapp');
  assert.equal(world.tables.smyl_proposal_followups[0].proposal_id, PROPOSAL);
  assert.equal(world.tables.smyl_proposal_followups[0].proposal_revision, 2);
  await dispatch();
  assert.equal(world.tables.smyl_proposal_followups.length, 1, 'no se duplica');
  assert.equal(scheduledCalls().length, 1);
}));

test('sin chat de WhatsApp espera y, pasado un día, falla sin enviar nada', async (t) => scenario(t, async () => {
  world.tables.camila_lana_handoffs.length = 0;
  const message = world.addMessage();
  const first = await dispatch();
  assert.equal(first.summary.waiting, 1);
  assert.equal(world.message(message.id).status, 'pending');
  assert.equal(scheduledCalls().length, 0);
  const old = world.addMessage({ step: 2, dueAt: Date.now() - 30 * HOUR });
  await dispatch();
  assert.equal(world.message(old.id).status, 'failed');
}));

test('si la clínica exige consentimiento, no se manda sin él', async (t) => scenario(t, async () => {
  world.tables.smyl_reminder_settings[0].require_consent = true;
  const message = world.addMessage();
  const result = await dispatch();
  assert.equal(result.summary.skipped, 1);
  assert.equal(world.message(message.id).status, 'cancelled');
  assert.equal(scheduledCalls().length, 0);
}));

test('apagado no sale nada: un mensaje ya reclamado se cancela', async (t) => scenario(t, async () => {
  world.tables.smyl_reminder_settings[0].enabled = true;
  world.tables.smyl_reminder_settings[0].template_id = TEMPLATE;
  world.tables.smyl_reminder_settings[0].quote_enabled = false;
  const message = world.addMessage();
  await dispatch();
  assert.equal(world.message(message.id).status, 'cancelled');
  assert.equal(scheduledCalls().length, 0);
}));

test('activar valida la plantilla y solo cubre cotizaciones presentadas desde ese momento', async (t) => scenario(t, async () => {
  world.tables.smyl_reminder_settings[0].quote_enabled = false;
  world.tables.smyl_reminder_settings[0].quote_since = null;
  const wrongCount = await (await post({ action: 'save_settings', kind: 'quote', enabled: true, template_id: TEMPLATE, variables: [{ source: 'clinic' }] })).json();
  assert.match(wrongCount.error, /necesita 3 variables/);
  const wrongSource = await (await post({ action: 'save_settings', kind: 'quote', enabled: true, template_id: TEMPLATE, variables: [{ source: 'date' }, { source: 'time' }, { source: 'clinic' }] })).json();
  assert.match(wrongSource.error, /no son válidas para cotizaciones/);
  const noTemplate = await (await post({ action: 'save_settings', kind: 'quote', enabled: true, variables: [] })).json();
  assert.match(noTemplate.error, /Elige una plantilla/);
  const before = Date.now();
  const ok = await (await post({ action: 'save_settings', kind: 'quote', enabled: true, template_id: TEMPLATE, variables: [{ source: 'patient_first_name' }, { source: 'proposal_folio' }, { source: 'clinic' }] })).json();
  assert.equal(ok.ok, true);
  const row = world.tables.smyl_reminder_settings[0];
  assert.equal(row.quote_enabled, true);
  assert.equal(row.quote_template_name, 'cotizacion_seguimiento_v1');
  assert.ok(new Date(row.quote_since).getTime() >= before - 1000, 'quote_since nace al encender');
}));

test('apagar cancela lo pendiente, también en LANA', async (t) => scenario(t, async () => {
  const sent = world.addMessage();
  await dispatch();
  const pending = world.addMessage({ step: 2 });
  const off = await (await post({ action: 'save_settings', kind: 'quote', enabled: false })).json();
  assert.equal(off.ok, true);
  assert.equal(world.message(sent.id).status, 'cancelled');
  assert.equal(world.message(pending.id).status, 'cancelled');
  assert.equal(world.lana.scheduled[0].status, 'cancelado');
}));

test('la configuración devuelve el estado del seguimiento de cotizaciones y su resumen', async (t) => scenario(t, async () => {
  world.addMessage({ status: 'sent' });
  const settings = await (await post({ action: 'settings' })).json();
  assert.equal(settings.settings.quote_enabled, true);
  assert.equal(settings.overview.quote_sent, 1);
}));
