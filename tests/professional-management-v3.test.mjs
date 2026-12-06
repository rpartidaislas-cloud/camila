import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import { assertAssetVersionAtLeast } from './helpers/asset-version.mjs';
const read=path=>readFileSync(new URL(path,import.meta.url),'utf8');
const navigation=read('../smyl-navigation.js');
const shell=read('../smyl-professional-v3.js');
const styles=read('../smyl-professional-v3.css');
const app=read('../app.html');
const worker=read('../sw.js');

test('la navegación principal refleja el trabajo completo de una clínica dental',()=>{
  for(const area of ['Inicio','Agenda','Pacientes','Cobros y caja','Chat']) assert.match(navigation,new RegExp("\\['"+area+"'"));
  assert.match(navigation,/detailsGroup\('Mensajería', MESSAGING/);
  assert.doesNotMatch(navigation,/\['Tratamientos', 'propuestas'/);
  assert.doesNotMatch(navigation,/\['Alertas', 'notificaciones'/);
  assert.match(navigation,/Servicios y plantillas/);
  assert.match(navigation,/Inventario/);
  assert.match(navigation,/Reportes/);
  assert.match(navigation,/openPanelAdmin/);
});

test('el sistema visual reduce ruido y conserva jerarquía responsive',()=>{
  assert.match(styles,/--color-primary:#194391/);
  assert.match(styles,/\.sidebar\{width:248px;background:#0e153b/);
  assert.match(styles,/\.pro-mobile-nav\{grid-template-columns:repeat\(5/);
  assert.match(styles,/position:fixed;z-index:850/);
  assert.match(styles,/backdrop-filter:none/);
  assert.match(styles,/@media\(max-width:768px\)/);
  assert.match(styles,/prefers-reduced-motion/);
});

test('el expediente y los tratamientos ofrecen continuidad operativa',()=>{
  // Ficha, etapa 2: ya no hay barra encima de la ficha; Agendar cita vive en «Próxima cita» del Resumen y Nueva nota en Consulta (smyl-patient-360.js).
  assert.doesNotMatch(shell,/function patientBar\(/);
  for(const action of ['Agendar cita','Nueva evolución','Cotizar','Cobrar','Enviar mensaje']) assert.doesNotMatch(shell,new RegExp(`\\['${action}','`));
  for(const step of ['Valoración','Plan','Cotización','Aceptación','Atención','Cierre']) assert.match(shell,new RegExp(step));
  assert.match(shell,/SmylSchedule\.forPatient/);
  assert.match(shell,/SmylProposals\.forPatient/);
  assert.match(shell,/SmylFinance\.forPatient/);
  assert.match(shell,/propuestas:\['Cotizaciones'/);
});

test('las tareas frecuentes se resuelven por proceso y paciente',()=>{
  for(const label of ['¿Qué necesitas hacer?','Agendar cita','Preparar cotización','Registrar cobro','Selecciona al paciente','Registrar paciente nuevo']) assert.match(shell,new RegExp(label));
  assert.match(shell,/from\('camila_pacientes'\)/);
  assert.match(shell,/eq\('tenant_id',window\.tenantId\)/);
  assert.match(shell,/Ninguna acción se confirma automáticamente/);
  assert.match(styles,/\.pro-task-dialog/);
  assert.match(styles,/\.pro-task-options/);
  assert.match(read('./fixtures/smyl-doctor-tasks-preview.html'),/SmylCareTasks|smyl-professional-v3\.js/);
});

test('web, móvil y PWA entregan el mismo panel profesional',()=>{
  assert.match(app,/smyl-professional-v3\.css\?v=17/);
  assertAssetVersionAtLeast(app, 'smyl-professional-v3.js', 18);
  assert.match(app,/smyl-navigation\.js\?v=(?:9|[1-3][0-9])/);
  assert.match(worker,/smyl-v263-lana-connection-recovery/);
  assert.equal(shell,read('../mobile/www/smyl-professional-v3.js'));
  assert.equal(styles,read('../mobile/www/smyl-professional-v3.css'));
  assert.equal(navigation,read('../mobile/www/smyl-navigation.js'));
});
