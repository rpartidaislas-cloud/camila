import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const hub = createRequire(import.meta.url)('../smyl-settings-hub.js');

test('las secciones siguen las tareas administrativas de la clínica', () => {
  assert.deepEqual(hub.SECTIONS.map(s => s.id), ['clinica', 'equipo', 'agenda', 'catalogo', 'canales', 'cobros', 'cuenta']);
  assert.deepEqual(hub.SECTIONS.map(s => s.title), ['Clínica', 'Equipo', 'Agenda', 'Catálogo', 'Canales', 'Cobros y caja', 'Cuenta y seguridad']);
  assert.ok(hub.SECTIONS.every(section => section.icon), 'cada área necesita un icono funcional');
  assert.ok(hub.SECTIONS.every(section => section.items.every(item => item.group && item.icon)), 'cada tarea debe pertenecer a un grupo y tener icono');
  assert.deepEqual(hub.groupedItems(hub.SECTIONS[4]).map(group => [group.name, group.items.length]), [
    ['Cuentas conectadas', 3],
    ['Atención automática', 2],
    ['Mensajes', 1],
    ['Herramientas del equipo', 2]
  ]);
  // Sin duplicados: cada pantalla aparece una sola vez y las que ya viven en otro módulo no se repiten aquí.
  const titles = hub.SECTIONS.flatMap(s => s.items.map(i => i.title));
  assert.equal(new Set(titles).size, titles.length, 'no hay entradas repetidas');
  for (const gone of ['Recibos', 'Corte de caja', 'Horarios y servicios', 'Confirmaciones', 'Mi cuenta', 'Formas de pago y anticipo']) {
    assert.ok(!titles.includes(gone), `${gone} ya no está en Configuración`);
  }
});

test('cada pantalla de configuración que existe hoy tiene su tarjeta y nada se queda sin camino', () => {
  const routes = new Set(hub.SECTIONS.flatMap(s => s.items.filter(i => !i.soon).map(i => i.route)));
  for (const route of ['clinica', 'mi-consultorio', 'caja', 'precios', 'inventario', 'agenda', 'conexiones', 'sim-config', 'directorio', 'lanzamiento', 'seguridad']) {
    assert.ok(routes.has(route), `falta la ruta ${route}`);
  }
  for (const item of hub.SECTIONS.flatMap(s => s.items)) {
    assert.ok(item.soon || item.route, `${item.title} no lleva a ningún lado`);
    assert.ok(item.desc && item.desc.length > 10, `${item.title} necesita descripción`);
  }
  // Nada «Próximamente»: lo que no existe no se muestra.
  assert.deepEqual(hub.SECTIONS.flatMap(s => s.items).filter(i => i.soon).map(i => i.title), []);
});

test('los avisos de estado salen de verificaciones reales y no inventan nada si no se pudo verificar', () => {
  const results = { hours: { done: true }, whatsapp: { done: false }, template: { done: false, waiting: true }, reminders: { unknown: true } };
  assert.deepEqual({ ...hub.status('hours', results) }, { text: 'Horario listo', tone: 'ok' });
  assert.deepEqual({ ...hub.status('whatsapp', results) }, { text: 'Sin conectar', tone: 'todo' });
  assert.deepEqual({ ...hub.status('template', results) }, { text: 'En revisión', tone: 'wait' });
  assert.equal(hub.status('reminders', results), null, 'sin verificación no hay aviso');
  assert.equal(hub.status('hours', null), null);
  assert.equal(hub.status('services', null, null), null);
  assert.equal(hub.status('services', null, 0).tone, 'todo');
  assert.equal(hub.status('services', null, 3).text, '3 activos');
  const clinica = hub.SECTIONS[0], canales = hub.SECTIONS[4];
  assert.equal(hub.pendingCount(clinica, { hours: { done: false } }, 1), 1);
  assert.equal(hub.pendingCount(canales, { whatsapp: { done: false }, template: { done: true } }, 1), 1);
  assert.equal(hub.pendingCount(canales, null, null), 0);
});

test('el menú da acceso directo a Canales y mantiene registradas las demás rutas administrativas', () => {
  const nav = read('smyl-navigation.js');
  assert.match(nav, /var SETTINGS = \[\['Configuración', 'configuracion', 'settings'\]\];/);
  assert.match(nav, /\['Chat', 'inbox', 'messages'\],\s*\['Canales', 'conexiones', 'channels'\]/);
  assert.match(nav, /var REGISTRY = \[/);
  for (const route of ['clinica', 'lanzamiento', 'seguridad', 'mi-cuenta', 'sim-config', 'directorio']) {
    assert.match(nav, new RegExp(`\\['[^']+', '${route}', '[a-z]+'\\]`), `${route} debe seguir registrada`);
  }
  assert.doesNotMatch(nav, /\['Canales y asistente', 'conexiones'/);
  assert.doesNotMatch(nav.match(/var SETTINGS_ROUTES = \[[^\]]+\]/)[0], /conexiones/);
  assert.match(nav, /registry\.hidden = true/);
  assert.match(nav, /\['Simulaciones', 'historial', 'history'\]/);
  assert.match(nav, /button\.dataset\.also = SETTINGS_ROUTES\.join\(' '\)/);
  assert.match(read('smyl-professional-v3.js'), /configuracion:\['Configuración'/);
});

test('la pantalla solo navega: no escribe datos y no guarda secretos', () => {
  const source = read('smyl-settings-hub.js');
  assert.doesNotMatch(source, /\.insert\(|\.update\(|\.upsert\(|\.delete\(|rpc\(|functions\.invoke/);
  assert.doesNotMatch(source, /token|secret|api[_-]?key/i);
  assert.match(source, /localStorage/);
  assert.match(source, /catch \(_\) \{ return null; \}/);
  assert.match(read('smyl-clinic-setup.js'), /results: function \(\) \{ return isOwner\(\) && state\.tenant === window\.tenantId \? state\.results : null; \}/);
});

test('la configuración se distribuye igual en web, móvil y PWA', () => {
  for (const file of ['smyl-settings-hub.js', 'smyl-settings-hub.css', 'smyl-navigation.js', 'smyl-navigation.css', 'smyl-connections.js', 'smyl-connections.css', 'smyl-clinic-setup.js', 'smyl-professional-v3.js', 'app.html', 'sw.js']) {
    assert.equal(read(path.join('mobile', 'www', file)), read(file), `${file} difiere en mobile/www`);
  }
  const app = read('app.html'), sw = read('sw.js');
  for (const asset of ['smyl-settings-hub.js', 'smyl-settings-hub.css', 'smyl-navigation.js', 'smyl-navigation.css', 'smyl-connections.js', 'smyl-connections.css']) {
    const escaped = asset.replaceAll('.', '\\.');
    const pin = app.match(new RegExp(`${escaped}\\?v=(\\d+)`));
    assert.ok(pin, `${asset} debe tener versión en app.html`);
    assert.match(sw, new RegExp(`/camila/${escaped}\\?v=${pin[1]}`), `${asset} debe usar la misma versión en el service worker`);
  }
});

test('el espacio evita el título duplicado y separa las tareas en grupos y filas', () => {
  const source = read('smyl-settings-hub.js');
  const css = read('smyl-settings-hub.css');
  assert.doesNotMatch(source, /CENTRO ADMINISTRATIVO|Configuración \/ /);
  assert.match(source, /settings-hub-aside/);
  assert.match(source, /settings-hub-picker/);
  assert.match(source, /settings-hub-group/);
  assert.match(source, /settings-hub-row/);
  assert.doesNotMatch(source, /settings-hub-card/);
  assert.match(css, /grid-template-columns:244px minmax\(0,1fr\)/);
  assert.match(css, /settings-hub-list/);
  assert.match(css, /settings-hub-row-action/);
});

test('cada acceso abre el área exacta sin sondear ni simular clics repetidos', () => {
  const targets = Object.fromEntries(hub.SECTIONS.flatMap(s => s.items).filter(i => i.target).map(i => [i.title, i.target]));
  const workspaces = Object.fromEntries(hub.SECTIONS.flatMap(s => s.items).filter(i => i.workspace).map(i => [i.title, i.workspace]));
  assert.equal(targets['Personas'], '[data-ca-team-view="people"]');
  assert.equal(targets['Roles y permisos'], '[data-ca-team-view="roles"]');
  assert.equal(targets['Profesionales'], '.clinic-admin-filter[data-filter="doctors"]');
  assert.equal(targets['Sucursales y espacios'], '[data-ca-tab="operacion"]');
  assert.equal(targets['Facturación'], undefined); // se incrusta por elemento, no por pestaña
  assert.equal(workspaces['WhatsApp Business'], 'whatsapp');
  assert.equal(workspaces['Messenger'], 'messenger');
  assert.equal(workspaces['Instagram'], 'instagram');
  assert.equal(workspaces['SMYL Asistente'], 'assistant');
  assert.equal(workspaces['Automatizaciones'], 'automations');
  assert.equal(workspaces['Plantillas de WhatsApp'], 'templates');
  assert.equal(workspaces['Probar al asistente'], 'lab');
  // Cada selector existe de verdad en el código de su pantalla.
  assert.match(read('smyl-clinic-admin.js'), /data-ca-tab/);
  assert.match(read('smyl-finance.js'), /id="billing-setup"|sec\.id='billing-setup'/);
  assert.match(read('smyl-navigation.js'), /dataset\.connectionTab = entry\[0\]/);
  assert.match(read('smyl-schedule.js'), /data-schedule-tab="settings"/);
  const source = read('smyl-settings-hub.js');
  assert.match(source, /Abrir centro de canales/);
  assert.match(source, /SmylConnectionsWorkspace/);
  const goBlock = source.slice(source.indexOf('function go(item)'), source.indexOf('function actionLabel'));
  assert.doesNotMatch(goBlock, /tries\+\+ < 80/);
  assert.doesNotMatch(read('smyl-navigation.js').match(/var SETTINGS_ROUTES = \[[^\]]+\]/)[0], /plantillas/);
});

test('Personas, permisos, profesionales, Facturación y Recordatorios se muestran dentro de Configuración sin copiarse', () => {
  const embedded = Object.fromEntries(hub.SECTIONS.flatMap(s => s.items).filter(i => i.embed).map(i => [i.title, i]));
  assert.deepEqual(Object.keys(embedded).sort(), ['Facturación', 'Pagos en línea (Openpay)', 'Personas', 'Profesionales', 'Recordatorios de cita', 'Roles y permisos', 'Sucursales y espacios']);
  assert.equal(embedded['Recordatorios de cita'].element, '#schedule-reminders-card');
  assert.equal(embedded['Facturación'].element, '#billing-setup');
  assert.equal(embedded['Personas'].route, 'clinica');
  assert.equal(embedded['Roles y permisos'].route, 'clinica');
  assert.equal(embedded['Profesionales'].route, 'clinica');
  const source = read('smyl-settings-hub.js');
  // Se reubica el mismo elemento y una marca de posición guarda su lugar para devolverlo al salir.
  assert.match(source, /document\.createComment\('settings-hub'\)/);
  assert.match(source, /detail\.mark\.parentNode\.insertBefore\(detail\.node, detail\.mark\)/);
  assert.match(source, /if \(route !== 'configuracion'\) \{ channelView = null; restoreDetail\(\); \}/);
  assert.match(source, /if \(!node\) return go\(item\);/);
  assert.match(source, /host\.append\(detail\.node\)/);
  assert.doesNotMatch(source, /cloneNode|innerHTML\s*=/);
  // El módulo de recordatorios solo vuelve a montar su tarjeta si no existe: al estar reubicada no se duplica.
  assert.match(read('smyl-reminders.js'), /document\.getElementById\('schedule-reminders-card'\)\) return Boolean\(grid\)/);
  assert.match(read('smyl-settings-hub.css'), /\.settings-hub-embed>\.pantalla/);
});
