import { assertAssetVersionAtLeast } from './helpers/asset-version.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const nav = readFileSync(new URL('../smyl-navigation.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../smyl-navigation.css', import.meta.url), 'utf8');
const app = readFileSync(new URL('../app.html', import.meta.url), 'utf8');
const sw = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');

test('la navegación principal prioriza el trabajo diario del dentista', () => {
  assert.match(nav, /\['Inicio', 'dashboard'/);
  assert.match(nav, /\['Pacientes', 'pacientes'/);
  assert.match(nav, /\['Agenda', 'agenda'/);
  assert.match(nav, /\['Chat', 'inbox'/);
  assert.match(nav, /\['Chat', 'inbox', 'messages'\],\s*\['Canales', 'conexiones', 'channels'\]/, 'Canales debe aparecer inmediatamente después de Chat');
  assert.match(nav, /detailsGroup\('Mensajería', MESSAGING/);
  assert.match(nav, /detailsGroup\('Mi clínica', BUSINESS/);
  // Todos los ajustes viven en la pantalla Configuración: el menú solo tiene ese acceso.
  assert.match(nav, /var SETTINGS = \[\['Configuración', 'configuracion', 'settings'\]\]/);
  assert.match(nav, /SETTINGS\.forEach\(function \(entry\) \{ nav\.append\(navItem\(entry, false\)\); \}\);/);
});

test('las herramientas de baja frecuencia ya no compiten en el primer nivel', () => {
  assert.doesNotMatch(nav, /\['Canales y asistente', 'conexiones'/, 'el registro oculto no debe duplicar el acceso visible a Canales');
  assert.doesNotMatch(nav.match(/var SETTINGS_ROUTES = \[[^\]]+\]/)[0], /conexiones/, 'Canales no debe marcar Configuración como activa');
  assert.match(nav, /\['Preparación operativa', 'lanzamiento'/);
  assert.match(nav, /\['Servicios y plantillas', 'precios'/);
  assert.doesNotMatch(nav, /\['Tratamientos', 'propuestas'/);
  assert.doesNotMatch(nav, /\['Alertas', 'notificaciones'/);
  assert.doesNotMatch(nav, /\['Nuevo diseño', 'nuevo-diseno'/);
  assert.match(nav, /\['Nueva simulación', '__new_simulation'/);
  assert.match(nav, /var SETTINGS = \[/);
});

test('Centro de canales tiene un resumen, cuentas y herramientas ordenadas por propósito', () => {
  assert.match(nav, /\['channels','Resumen',TAB_ICONS\.overview,'overview'\]/);
  assert.match(nav, /\['whatsapp','WhatsApp Business','<img src="icons\/brands\/whatsapp\.svg" alt="">','accounts'\]/);
  assert.match(nav, /\['messenger','Messenger','<img src="icons\/brands\/messenger\.svg" alt="">','accounts'\]/);
  assert.match(nav, /\['instagram','Instagram','<img src="icons\/brands\/instagram\.svg" alt="">','accounts'\]/);
  assert.match(nav, /\['assistant','SMYL Asistente',TAB_ICONS\.assistant,'attention'\]/);
  assert.match(nav, /\['templates','Plantillas WhatsApp',TAB_ICONS\.templates,'messages'\]/);
  assert.match(nav, /\['automations','Automatizaciones',TAB_ICONS\.automations,'attention'\]/);
  assert.match(nav, /\['lab','Probar al asistente',TAB_ICONS\.lab,'control'\]/);
  assert.match(nav, /preview\.dataset\.connectionPane|labPane\.dataset\.connectionPane = 'lab'/);
  assert.match(nav, /data-channel-slot/);
  assert.match(nav, /smyl_connections_workspace/);
  assert.match(nav, /role', 'tablist'|role="tablist"/);
  assert.match(nav, /role', 'tab'|role="tab"/);
  assert.match(nav, /aria-controls/);
  assert.match(nav, /connections-mobile-picker/);
  assert.match(css, /\.connections-tabs/);
  assert.match(css, /\.connections-channel-config/);
});

test('web y PWA cargan la arquitectura centralizada', () => {
  assertAssetVersionAtLeast(app, 'smyl-navigation.js', 9);
  assert.match(app, /smyl-navigation\.css\?v=(?:[5-9]|[1-9][0-9])/);
  assert.match(sw, /smyl-v263-lana-connection-recovery/);
  assertAssetVersionAtLeast(sw, 'smyl-navigation.js', 9);
  assert.match(sw, /icons\/brands\/whatsapp\.svg/);
});
