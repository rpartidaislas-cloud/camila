import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { assertAssetVersionAtLeast } from './helpers/asset-version.mjs';
import {
  GMAIL_OAUTH_SCOPE, GMAIL_SEND_SCOPE, normalizeEmail, proposalMessage, providerFailure, testMessage,
} from '../supabase/functions/_shared/gmail-core.mjs';

const read = (file) => fs.readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const decodeRaw = (raw) => Buffer.from(raw.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');

test('Google identifica cada cuenta y conserva Gmail en modo de sólo envío', () => {
  assert.equal(GMAIL_SEND_SCOPE, 'https://www.googleapis.com/auth/gmail.send');
  assert.equal(GMAIL_OAUTH_SCOPE, 'openid email https://www.googleapis.com/auth/gmail.send');
  assert.equal(normalizeEmail(' Clinica@Ejemplo.mx '), 'clinica@ejemplo.mx');
  for (const invalid of ['', 'sin-arroba', 'a@b', 'a@example.com\r\nBcc:x@evil.test']) assert.equal(normalizeEmail(invalid), '');
});

test('la propuesta usa el remitente elegido y envía sólo el enlace privado', () => {
  const message = proposalMessage({
    from: 'guadalupe@clinicadental.mx', to: 'paciente@example.mx', clinicName: 'Clínica Prueba', patientName: 'Paciente',
    portalUrl: 'https://app.smyldesign.ai/my-smyl-private.html#access=11111111-1111-4111-8111-111111111111.' + 'a'.repeat(64),
  });
  const mime = decodeRaw(message.raw);
  assert.match(mime, /<guadalupe@clinicadental\.mx>/);
  assert.match(mime, /To: paciente@example\.mx/);
  assert.match(mime, /#access=/);
  assert.match(mime, /código de acceso por separado/i);
  assert.doesNotMatch(mime, /diagnóstico del paciente|radiograf[ií]a|nota cl[ií]nica/i);
  assert.doesNotMatch(mime, /(PIN|código)\s*[:#-]?\s*\d{6}/i);
});

test('la prueba se dirige a la misma cuenta y declara que no contiene pacientes', () => {
  const mime = decodeRaw(testMessage('andares@clinicadental.mx', 'Clínica Andares').raw);
  assert.match(mime, /To: andares@clinicadental\.mx/);
  assert.match(mime, /<andares@clinicadental\.mx>/);
  assert.match(mime, /no contiene datos de pacientes/i);
});

test('los errores del proveedor distinguen reconexión, límite e incertidumbre', () => {
  assert.deepEqual(providerFailure(401), { errorCode: 'oauth_revoked', connectionError: 'oauth_revoked', httpStatus: 412 });
  assert.equal(providerFailure(429).errorCode, 'gmail_rate_limited');
  assert.equal(providerFailure(503).errorCode, 'request_uncertain');
  assert.equal(providerFailure(400, { error: { message: 'Invalid recipient' } }).errorCode, 'invalid_recipient');
});

test('el backend separa permisos, identidad, sucursales y envío sin exponer tokens', () => {
  const start = read('supabase/functions/gmail-oauth-start/index.ts');
  const callback = read('supabase/functions/gmail-oauth-callback/index.ts');
  const connection = read('supabase/functions/gmail-connection/index.ts');
  const send = read('supabase/functions/gmail-send-proposal/index.ts');
  const oauth = read('supabase/functions/_shared/gmail-oauth.ts');
  const config = read('supabase/config.toml');
  assert.match(start, /code_challenge_method", "S256"/);
  assert.match(start, /scope", GMAIL_OAUTH_SCOPE/);
  assert.match(start, /messages\.manage/);
  assert.match(start, /branches\.all/);
  assert.match(callback, /googleIdentity\(accessToken\)/);
  assert.match(callback, /google_subject/);
  assert.match(oauth, /openidconnect\.googleapis\.com\/v1\/userinfo/);
  assert.match(oauth, /email_verified !== true/);
  assert.match(config, /\[functions\.gmail-oauth-callback\]\s+verify_jwt = false/);
  assert.match(connection, /messages\.read/);
  assert.match(connection, /messages\.respond/);
  assert.match(connection, /messages\.manage/);
  assert.match(connection, /smyl_member_branches/);
  assert.match(send, /smyl_gmail_claim_delivery/);
  assert.match(send, /p_connection_id: connectionId/);
  assert.match(send + connection, /users\/me\/messages\/send/);
  assert.match(send, /AbortSignal\.timeout\(15_000\)/);
  assert.doesNotMatch(send + connection + start + callback, /console\.(log|error)\([^\n]*(token|recipient_email)/i);
});

test('la migración convierte la conexión única en cuentas por clínica y sucursal', () => {
  const migration = read('supabase/migrations/20270126110000_smyl_gmail_multi_account.sql');
  assert.match(migration, /add column if not exists id uuid/);
  assert.match(migration, /create table public\.smyl_gmail_connection_branches/);
  assert.match(migration, /smyl_gmail_connections_tenant_default_idx/);
  assert.match(migration, /Keep one tenant default Gmail account/);
  assert.match(migration, /smyl_actor_has_permission_explicit\(p_actor,p_tenant,'messages\.manage'\)/);
  assert.match(migration, /smyl_actor_has_permission_explicit\(p_actor_id,p_tenant_id,'messages\.respond'\)/);
  assert.match(migration, /smyl_member_branches/);
  assert.match(migration, /connection_id,sender_email,branch_id/);
  assert.match(migration, /no guarda cuerpo, token, PIN ni dirección del destinatario/i);
  assert.doesNotMatch(migration, /sender_email\s*=\s*'apps@smyldesign\.ai'/);
});

test('la pantalla presenta varias cuentas, rutas automáticas y actividad compacta', () => {
  const gmail = read('smyl-gmail.js');
  const css = read('smyl-gmail.css');
  const html = read('app.html');
  const worker = read('sw.js');
  for (const phrase of ['Remitentes de la clínica', 'Conectar cuenta', 'Envíos recientes', 'Predeterminada', 'Disponible en todas las sucursales', 'Seguridad y alcance del correo']) assert.match(gmail, new RegExp(phrase));
  assert.match(gmail, /recommendedConnectionId/);
  assert.match(gmail, /connectionId: selectedId/);
  assert.match(gmail, /crypto\.randomUUID\(\)/);
  assert.match(css, /@media\(max-width:680px\)/);
  assert.match(css, /gmail-account-list\{display:grid;grid-template-columns:repeat\(2/);
  assert.match(html, /smyl-gmail\.js\?v=4/);
  assertAssetVersionAtLeast(html, 'smyl-gmail.css', 3);
  assert.match(worker, /gmail-multi-account-v1/);
});

test('web y PWA mantienen el módulo de correo idéntico', () => {
  for (const file of ['smyl-gmail.js', 'smyl-gmail.css', 'smyl-messaging.js', 'smyl-messaging.css', 'app.html', 'sw.js', 'privacidad.html']) {
    assert.equal(read(file), read('mobile/www/' + file), file);
  }
});
