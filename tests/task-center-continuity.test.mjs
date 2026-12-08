import { assertAssetVersionAtLeast } from './helpers/asset-version.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = path => fs.readFileSync(new URL(path, import.meta.url), 'utf8');
const app=read('../app.html'), script=read('../smyl-task-center.js'), styles=read('../smyl-task-center.css'), nav=read('../smyl-navigation.js'), home=read('../smyl-daily-home.js'), worker=read('../sw.js');

test('Centro de alertas separa pendientes operativos de novedades',()=>{
  for(const label of ['CENTRO DE ALERTAS','Lo pendiente, sin ruido.','Pendientes','Novedades','Responsable:']) assert.match(script,new RegExp(label));
  assert.match(app,/notificaciones: cargarNotificaciones/);
  assert.doesNotMatch(app,/notificaciones: function\(\) \{ marcarTodasLeidas\(\)/);
  assert.match(script,/data-task-read-all/);
  assert.match(script,/camila_notis_leidas_/);
});

test('cada alerta conserva origen, responsable y destino',()=>{
  for(const source of ['Agenda','Mensajes','Inventario']) assert.match(script,new RegExp("source:'"+source+"'"));
  for(const owner of ['Recepción','Equipo clínico','Atención al paciente','Administración']) assert.match(script,new RegExp("owner:'"+owner+"'"));
  for(const route of ["route:'agenda'","route:'inbox'","route:'inventario'"]) assert.match(script,new RegExp(route));
  assert.doesNotMatch(script,/\.insert\(|\.update\(|\.delete\(/);
});

test('las fuentes operativas siguen protegidas por tenant y permisos existentes',()=>{
  for(const table of ['smyl_appointments','smyl_appointment_requests','smyl_appointment_reminders']) assert.match(script,new RegExp("from\\('"+table+"'\\)"));
  assert.match(script,/eq\('tenant_id',state\.tenant\)/);
  assert.match(script,/smyl_inventory_snapshot/);
  assert.match(script,/Promise\.allSettled/);
  assert.match(script,/SmylLanaAttention\.getSummary/);
});

test('los pendientes siguen accesibles desde Inicio sin ocupar un módulo del menú',()=>{
  assert.doesNotMatch(nav,/\['Alertas', 'notificaciones', 'alerts'\]/);
  assert.match(nav,/var daily = PRIMARY\.slice\(1\)/);
  assert.match(home,/data-home-more-alerts/);
  assert.match(home,/route\('notificaciones'\)/);
  assert.match(styles,/pro-nav-count/);
});

test('etapa 5 se distribuye en web, PWA y fixture responsive',()=>{
  assert.match(app,/smyl-task-center\.css\?v=1/);assertAssetVersionAtLeast(app,'smyl-task-center.js',11);assertAssetVersionAtLeast(app, 'smyl-navigation.js', 9);assert.match(app,/smyl-daily-home\.js\?v=(?:[7-9]|1[0-9]|2[0-9])/);
assert.match(worker,/smyl-v263-lana-connection-recovery/);assertAssetVersionAtLeast(worker,'smyl-task-center.js',11);assert.match(styles,/@media\(max-width:700px\)/);
  assert.match(read('./fixtures/smyl-task-center-stage5-preview.html'),/smyl-task-center\.js/);
  assert.equal(script,read('../mobile/www/smyl-task-center.js'));assert.equal(styles,read('../mobile/www/smyl-task-center.css'));
});

test('Finanzas pendientes aparecen en el Centro de alertas y en «Atención requerida» del Inicio con el mismo conteo del menú', () => {
  const finance = read('../smyl-finance.js');
  assert.match(finance, /navBadge\.sent!==count[\s\S]*?new CustomEvent\('smyl:billing-updated',\{detail:\{pending:count\}\}\)/);
  assert.match(script, /smyl:billing-updated/);
  assert.match(script, /source:'Cobros y caja'[\s\S]*?route:'caja',action:'Cobrar'/);
  assert.match(script, /state\.billing&&state\.billing\.pending>0/);
  // Sin permiso de finanzas la función de sólo lectura no devuelve citas y el evento nunca llega: no hay tarea de Finanzas.
  assert.doesNotMatch(script, /smyl_finance_|smyl_appointment_billing/);
  const app = read('../app.html');
  const dashboard = app.slice(app.indexOf('async function cargarDashboard()'), app.indexOf('// PACIENTES'));
  assert.match(dashboard, /SmylLanaAttention\.load\(true\)/);
  assert.doesNotMatch(dashboard, /camila_pacientes|camila_casos|st-pacientes|dash-ultimos-casos/, 'el Inicio ya no consulta datos para el tablero anterior');
});
