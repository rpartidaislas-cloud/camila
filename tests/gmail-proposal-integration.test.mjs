import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { GMAIL_SCOPE, GMAIL_SENDER, normalizeEmail, proposalMessage, providerFailure, testMessage } from '../supabase/functions/_shared/gmail-core.mjs';

const read = (file) => fs.readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const decodeRaw = (raw) => Buffer.from(raw.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');

test('el correo usa el alcance mínimo y un remitente único', () => {
  assert.equal(GMAIL_SCOPE, 'https://www.googleapis.com/auth/gmail.send');
  assert.equal(GMAIL_SENDER, 'apps@smyldesign.ai');
  assert.equal(normalizeEmail(' Paciente@Ejemplo.mx '), 'paciente@ejemplo.mx');
  for (const invalid of ['', 'sin-arroba', 'a@b', 'a@example.com\r\nBcc:x@evil.test']) assert.equal(normalizeEmail(invalid), '');
});

test('la propuesta envía sólo el enlace privado y nunca el código ni contenido clínico', () => {
  const message = proposalMessage({
    to: 'paciente@example.mx', clinicName: 'Clínica Prueba', patientName: 'Paciente',
    portalUrl: 'https://app.smyldesign.ai/my-smyl-private.html#access=11111111-1111-4111-8111-111111111111.' + 'a'.repeat(64),
  });
  const mime = decodeRaw(message.raw);
  assert.match(mime, /From: SMYL <apps@smyldesign\.ai>/);
  assert.match(mime, /To: paciente@example\.mx/);
  assert.match(mime, /#access=/);
  assert.match(mime, /código de acceso por separado/i);
  assert.doesNotMatch(mime, /diagnóstico del paciente|radiograf[ií]a|nota cl[ií]nica/i);
  assert.doesNotMatch(mime, /(PIN|código)\s*[:#-]?\s*\d{6}/i);
});

test('la prueba se dirige al remitente y declara que no contiene pacientes', () => {
  const mime = decodeRaw(testMessage().raw);
  assert.match(mime, /To: apps@smyldesign\.ai/);
  assert.match(mime, /no contiene datos de pacientes/i);
});

test('los errores del proveedor distinguen reconexión, límite e incertidumbre', () => {
  assert.deepEqual(providerFailure(401), { errorCode: 'oauth_revoked', connectionError: 'oauth_revoked', httpStatus: 412 });
  assert.equal(providerFailure(429).errorCode, 'gmail_rate_limited');
  assert.equal(providerFailure(503).errorCode, 'request_uncertain');
  assert.equal(providerFailure(400, { error: { message: 'Invalid recipient' } }).errorCode, 'invalid_recipient');
});

test('las Edge Functions cierran autorización, conexión y envío sin exponer tokens al navegador', () => {
  const oauth = read('supabase/functions/gmail-oauth-start/index.ts');
  const callback = read('supabase/functions/gmail-oauth-callback/index.ts');
  const connection = read('supabase/functions/gmail-connection/index.ts');
  const send = read('supabase/functions/gmail-send-proposal/index.ts');
  const oauthShared = read('supabase/functions/_shared/gmail-oauth.ts');
  const config = read('supabase/config.toml');
  const migration = read('supabase/migrations/20261012370000_smyl_gmail_delivery.sql');
  assert.match(oauth, /code_challenge_method.*S256/);
  assert.match(oauth, /include_granted_scopes", "false"/);
  assert.match(oauth, /scope", GMAIL_SCOPE/);
  assert.match(oauth, /redirect_uri", GMAIL_REDIRECT_URI/);
  assert.match(callback, /redirect_uri: GMAIL_REDIRECT_URI/);
  assert.match(oauthShared, /GOOGLE_GMAIL_REDIRECT_URI/);
  assert.match(oauthShared, /gmail-oauth-callback/);
  assert.match(config, /\[functions\.gmail-oauth-callback\]\s+verify_jwt = false/);
  assert.match(connection, /action === "test"/);
  assert.match(send, /smyl_gmail_claim_delivery/);
  assert.match(send, /smyl_gmail_begin_delivery/);
  assert.match(send, /smyl_gmail_finish_delivery/);
  assert.match(send, /users\/\$\{encodeURIComponent\(GMAIL_SENDER\)\}\/messages\/send/);
  assert.match(send, /AbortSignal\.timeout\(15_000\)/);
  assert.doesNotMatch(send + connection + oauth + callback, /console\.(log|error)\([^\n]*(token|recipient_email)/i);
  assert.match(migration, /No message body, portal token, PIN, recipient address, images or clinical document is stored/);
  assert.match(migration, /p_actor_id is distinct from p_tenant_id/);
  assert.match(migration, /u\.rol='dueño' and u\.activo/);
});

test('la pantalla explica estados, prueba, actividad e idempotencia', () => {
  const gmail = read('smyl-gmail.js');
  const css = read('smyl-gmail.css');
  const html = read('app.html');
  const worker = read('sw.js');
  for (const phrase of ['Enviar prueba', 'Envíos recientes', 'Última verificación', 'Sólo enlaces privados de mySmyl', 'No se envió ningún correo']) assert.match(gmail, new RegExp(phrase));
  assert.match(gmail, /crypto\.randomUUID\(\)/);
  assert.match(gmail, /request_uncertain/);
  assert.match(css, /@media\(max-width:680px\)/);
  assert.match(html, /smyl-gmail\.js\?v=3/);
  assert.match(html, /smyl-gmail\.css\?v=2/);
  assert.match(worker, /gmail-integration-v1/);
});

test('web y PWA mantienen el módulo de correo idéntico', () => {
  for (const file of ['smyl-gmail.js', 'smyl-gmail.css', 'smyl-messaging.js', 'smyl-messaging.css', 'app.html', 'sw.js', 'privacidad.html']) {
    assert.equal(read(file), read('mobile/www/' + file), file);
  }
});
