import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assertAssetVersionAtLeast } from './helpers/asset-version.mjs';

const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const channels = read('supabase/functions/lana-channels/index.ts');
const ui = read('smyl-connections.js');
const css = read('smyl-connections.css');
const app = read('app.html');
const sw = read('sw.js');

test('el servidor reenvía la desconexión de WhatsApp a LANA solo con confirmación y permiso de dueño', () => {
  assert.match(channels, /if \(!canManage\) return json\(403, \{ error: "Solo el dueño de la clínica puede conectar canales\." \}\)/);
  assert.match(channels, /selected === "whatsapp" && body\.confirm_whatsapp !== true\) return json\(400, \{ error: "Confirma que quieres desconectar WhatsApp\." \}\)/);
  assert.match(channels, /`\/channels\/\$\{selected\}`, \{ method: "DELETE" \}/);
  assert.doesNotMatch(channels, /todavía requiere soporte/);
});

test('la fila de WhatsApp ofrece Desconectar y, tras desconectar, los modos para volver a conectar', () => {
  assert.match(ui, /var canDisconnect = connected && owner;/);
  assert.match(ui, /canDisconnect \? 'Desconectar'/);
  assert.match(ui, /if \(choices\) choices\.hidden = connected;/);
  assert.match(ui, /channel === 'instagram' \? 'instagram' : channel === 'whatsapp' \? 'whatsapp' : 'messenger'/);
});

test('el diálogo de WhatsApp explica qué se apaga y exige marcar una casilla; manda confirm_whatsapp', () => {
  assert.match(ui, /no habrá respuestas del asistente, confirmaciones ni recordatorios de citas por WhatsApp/);
  assert.match(ui, /SMYL no borra el historial de conversaciones y podrás volver a conectar este número u otro/);
  assert.match(ui, /if \(confirmButton\) confirmButton\.disabled = whatsapp;/);
  assert.match(ui, /if \(channel === 'whatsapp' && !\(ackBox && ackBox\.checked\)\) return;/);
  assert.match(ui, /\{ action: 'disconnect', channel: channel, confirm_whatsapp: true \}/);
  assert.match(css, /\.connections-unlink-ack\[hidden\]\{display:none\}/);
});

test('Messenger e Instagram no mandan la confirmación de WhatsApp', () => {
  assert.match(ui, /channel === 'whatsapp' \? \{ action: 'disconnect', channel: channel, confirm_whatsapp: true \} : \{ action: 'disconnect', channel: channel \}/);
});

test('las versiones nuevas viajan en la app y en la PWA', () => {
  assertAssetVersionAtLeast(app, 'smyl-connections.js', 34); assert.match(app, /smyl-connections\.js\?v=\d+&media=1/);
  assertAssetVersionAtLeast(app, 'smyl-connections.css', 24);
  assertAssetVersionAtLeast(sw, 'smyl-connections.js', 34); assert.match(sw, /smyl-connections\.js\?v=\d+&media=1/);
  assert.match(sw, /whatsapp-desconectar-v1/);
});
